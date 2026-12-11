// Whether a media step runs here or on a remote worker (PostPin Desktop, the headless worker).
//
// Every remote-capable BullMQ job goes through delegate(). While a remote worker that may work on
// the media's organization is online, the media gets a ProcessingTask, which a remote worker
// claims as a whole. Each job then becomes a ProcessingStep with its input, the job waits
// (delayed, so it holds no slot) and checks again until the step is done, then stores the result
// like a local run would. The flow, its order and its progress stay BullMQ's.
//
// The server's worker runs a step itself when no remote worker is online, when nobody claimed the
// media within REMOTE_WORKER_TIMEOUT, when the worker's lease ran out, when the step failed
// remotely, or when its result doesn't check out.
import { DelayedError, type Job } from "bullmq";
import { Upload } from "@aws-sdk/lib-storage";
import type { Readable } from "node:stream";
import type { Prisma } from "@postpin-io/shared/db";
import {
	eligibleWorkersWhere,
	STEP_RECHECK_MS,
	type RemoteStepName,
} from "@postpin-io/shared/processing";
import { getPresignedUrl } from "@postpin-io/shared/storage";
import {
	runStep,
	type SourceRef,
	type StepContext,
	type StepInput,
	type StepOutput,
} from "../executor/steps.ts";
import { prisma } from "./database.ts";
import { env } from "./env.ts";
import { getOriginalUrl, s3Client } from "./storage.ts";
// the same parts as a remote worker's; lib-storage buffers 4 of them per upload, 128 MiB
import { PART_SIZE } from "../remote/upload.ts";

/** A task that fell back to the server is tried remotely again after this, e.g. a later render */
const LOCAL_STALE_MS = 30 * 60 * 1000;

export interface Prepared<N extends RemoteStepName> {
	input: StepInput<N>;
	/** the bucket keys the step may store */
	outputs: string[];
}

export interface Delegable<N extends RemoteStepName, J extends Job, R> {
	step: N;
	/** What the step needs, read from the database; `skip` ends the job with that value */
	prepare(job: J): Promise<Prepared<N> | { skip: R }>;
	/**
	 * Stores the step's result and returns the job's return value. `remote`: a remote worker ran it,
	 * so check what it stored; throwing then runs the step here instead.
	 */
	apply(job: J, prepared: Prepared<N>, output: StepOutput<N>, remote: boolean): Promise<R>;
	/** Runs the step here; by default the executor with the server's context */
	local?(job: J, prepared: Prepared<N>, ctx: StepContext): Promise<StepOutput<N>>;
	/** Local runs wait for each other (transcodes: one at a time, they take every core) */
	exclusive?: boolean;
}

type MediaJob = Job<{ mediaId: string }>;

/** Runs `def` for the job: here, or by waiting for a remote worker */
export async function delegate<N extends RemoteStepName, J extends MediaJob, R>(
	job: J,
	token: string | undefined,
	def: Delegable<N, J, R>,
): Promise<R> {
	const route = await routeJob(job, def.step).catch((error: unknown) => {
		// remote workers are a bonus: never fail a job over them
		console.error(`[delegation] ${def.step} of ${job.data.mediaId}: routing failed`, error);
		return { kind: "local" } as const;
	});
	switch (route.kind) {
		case "local":
			return runLocally(job, def);
		case "create": {
			const prepared = await def.prepare(job);
			if ("skip" in prepared) return prepared.skip;
			await prisma.processingStep.upsert({
				where: { taskId_jobKey: { taskId: route.taskId, jobKey: jobKey(job) } },
				create: {
					taskId: route.taskId,
					jobKey: jobKey(job),
					name: def.step,
					input: prepared as unknown as Prisma.InputJsonValue,
					outputs: prepared.outputs,
				},
				update: {},
			});
			return wait(job, token, 0);
		}
		case "wait":
			return wait(job, token, route.progress);
		case "done": {
			const prepared = route.input as unknown as Prepared<N>;
			try {
				return await def.apply(job, prepared, route.result as StepOutput<N>, true);
			} catch (error) {
				console.warn(
					`[delegation] ${def.step} of ${job.data.mediaId}: the remote result doesn't check out, ` +
						"running it here",
					error,
				);
				await prisma.processingStep.update({
					where: { id: route.stepId },
					data: { status: "FAILED", error: `Rejected: ${(error as Error).message}` },
				});
				return runLocally(job, def);
			}
		}
	}
}

async function runLocally<N extends RemoteStepName, J extends MediaJob, R>(
	job: J,
	def: Delegable<N, J, R>,
): Promise<R> {
	const release = def.exclusive ? await exclusive.acquire() : () => {};
	try {
		const prepared = await def.prepare(job);
		if ("skip" in prepared) return prepared.skip;
		const ctx = serverContext(job);
		const output = def.local
			? await def.local(job, prepared, ctx)
			: await runStep(def.step, prepared.input, ctx);
		return await def.apply(job, prepared, output, false);
	} finally {
		release();
	}
}

/** Checks the step again in a while; DelayedError tells BullMQ the job isn't done nor failed */
async function wait(job: MediaJob, token: string | undefined, progress: number): Promise<never> {
	if (progress > 0) await job.updateProgress(progress).catch(() => {});
	await job.moveToDelayed(Date.now() + STEP_RECHECK_MS, token);
	throw new DelayedError();
}

export const jobKey = (job: Job) => `${job.queueName}:${job.id}`;

// ─── where a job goes ───────────────────────────────────────────────────────

type Route =
	| { kind: "local" }
	| { kind: "create"; taskId: string }
	| { kind: "wait"; progress: number }
	| { kind: "done"; stepId: string; input: Prisma.JsonValue; result: Prisma.JsonValue };

export async function routeJob(job: MediaJob, step: RemoteStepName): Promise<Route> {
	if (env.REMOTE_WORKER_TIMEOUT <= 0) return { kind: "local" };
	const { mediaId } = job.data;
	const now = new Date();
	const load = () =>
		prisma.processingTask.findUnique({
			where: { mediaId },
			include: { steps: { where: { jobKey: jobKey(job) } } },
		});

	let task = await load();
	const reopen =
		!task ||
		task.status === "RELEASED" ||
		(task.status === "LOCAL" && task.updatedAt.getTime() < now.getTime() - LOCAL_STALE_MS);
	if (reopen) {
		// a step that already ran keeps its result, e.g. a retry after the apply failed
		const done = task?.steps[0];
		if (done?.status === "COMPLETED") {
			return { kind: "done", stepId: done.id, input: done.input, result: done.result };
		}
		const org = await mediaOrganization(mediaId);
		if (!org || !(await anyWorkerOnline(org, step))) return { kind: "local" };
		if (!task) {
			// other jobs of the media ask at the same moment: the first one creates it
			await prisma.processingTask
				.create({
					data: { mediaId, organizationId: org.id, status: "PENDING", pendingSince: now },
				})
				.catch((error: { code?: string }) => {
					if (error.code !== "P2002") throw error;
				});
		} else {
			await prisma.processingTask.updateMany({
				where: { id: task.id, status: task.status, updatedAt: task.updatedAt },
				data: { status: "PENDING", pendingSince: now, workerId: null, leaseUntil: null },
			});
		}
		task = await load();
		if (!task) return { kind: "local" };
	}

	switch (task!.status) {
		case "LOCAL":
		case "RELEASED":
			return { kind: "local" };
		case "PENDING": {
			const timedOut =
				task!.pendingSince.getTime() + env.REMOTE_WORKER_TIMEOUT * 1000 < now.getTime();
			const org = timedOut ? null : await mediaOrganization(mediaId);
			if (timedOut || !org || !(await anyWorkerOnline(org, step))) {
				await prisma.processingTask.updateMany({
					where: { id: task!.id, status: "PENDING" },
					data: { status: "LOCAL" },
				});
				// a worker may have claimed it in between: then this asks again
				const current = await load();
				if (current?.status === "CLAIMED") return stepRoute(current);
				return { kind: "local" };
			}
			return stepRoute(task!);
		}
		case "CLAIMED": {
			if (!task!.leaseUntil || task!.leaseUntil < now) {
				console.warn(`[delegation] ${mediaId}: the remote worker's lease ran out, running here`);
				await prisma.processingTask.updateMany({
					where: { id: task!.id, status: "CLAIMED", leaseUntil: task!.leaseUntil },
					data: { status: "LOCAL", workerId: null, leaseUntil: null },
				});
				return { kind: "local" };
			}
			return stepRoute(task!);
		}
	}
}

function stepRoute(task: {
	id: string;
	steps: {
		id: string;
		status: string;
		progress: number;
		input: Prisma.JsonValue;
		result: Prisma.JsonValue;
	}[];
}): Route {
	const step = task.steps[0];
	if (!step) return { kind: "create", taskId: task.id };
	switch (step.status) {
		case "COMPLETED":
			return { kind: "done", stepId: step.id, input: step.input, result: step.result };
		case "FAILED":
			return { kind: "local" };
		default:
			return { kind: "wait", progress: step.progress };
	}
}

interface MediaOrganization {
	id: string;
	allowDesktopWorkers: boolean;
}

async function mediaOrganization(mediaId: string): Promise<MediaOrganization | null> {
	const exp = await prisma.export.findUnique({
		where: { mediaId },
		select: {
			timeline: {
				select: {
					project: {
						select: { organization: { select: { id: true, allowDesktopWorkers: true } } },
					},
				},
			},
		},
	});
	return exp?.timeline.project.organization ?? null;
}

async function anyWorkerOnline(org: MediaOrganization, step: RemoteStepName) {
	const count = await prisma.processingWorker.count({
		where: eligibleWorkersWhere({
			organizationId: org.id,
			step,
			allowDesktop: org.allowDesktopWorkers,
		}),
	});
	return count > 0;
}

/** Called when the media's processing is done: its task is no longer needed */
export async function closeTask(mediaId: string) {
	await prisma.processingTask.deleteMany({ where: { mediaId } });
}

// ─── running here ───────────────────────────────────────────────────────────

/** Reads from and writes to the bucket directly */
export function serverContext(job: Job): StepContext {
	const { mediaId } = job.data as { mediaId: string };
	return {
		source: (ref: SourceRef) =>
			ref.kind === "original"
				? getOriginalUrl(mediaId)
				: getPresignedUrl(s3Client, env, { mediaId, type: "proxy", proxyId: ref.proxyId }),
		put: async (key: string, body: Readable | Buffer, contentType: string) => {
			if (Buffer.isBuffer(body)) {
				await s3Client.putObject({
					Bucket: env.S3_BUCKET,
					Key: key,
					Body: body,
					ContentType: contentType,
				});
				return;
			}
			// lib-storage aborts the multipart upload itself when the body stream errors. The stream's
			// length is unknown, so it can't grow its 5 MiB default parts; some providers (Scaleway)
			// allow only 1000 parts, which would cap a proxy at 5 GB
			await new Upload({
				client: s3Client,
				params: { Bucket: env.S3_BUCKET, Key: key, Body: body, ContentType: contentType },
				partSize: PART_SIZE,
			}).done();
		},
		progress: (fraction: number) => {
			job.updateProgress(fraction).catch(console.error);
		},
		encoder: "libx264",
	};
}

/** One local run at a time for `exclusive` steps; the others wait in line */
function createLimiter(limit: number) {
	let running = 0;
	const queue: (() => void)[] = [];
	return {
		async acquire(): Promise<() => void> {
			if (running >= limit) await new Promise<void>((resolve) => queue.push(resolve));
			else running++;
			let released = false;
			return () => {
				if (released) return;
				released = true;
				const next = queue.shift();
				if (next) next();
				else running--;
			};
		},
	};
}

const exclusive = createLimiter(1);
