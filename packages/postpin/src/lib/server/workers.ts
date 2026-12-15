// Remote workers on the server side: worker keys, and what the runner API (WorkerController)
// does for a worker. The server's worker hands out the work (see the worker's lib/delegation.ts);
// this lets remote workers claim it, read their sources, store their files and report back.
import { createHash, randomBytes } from "node:crypto";
import { error } from "@sveltejs/kit";
import * as env from "$app/env/private";
import { building, version } from "$app/env";
import {
	CreateMultipartUploadCommand,
	GetObjectCommand,
	PutObjectCommand,
	UploadPartCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { Job } from "bullmq";
import { getQueue, Queues, type QueueName } from "@postpin-io/shared/queue";
import { Prisma } from "@postpin-io/shared/db";
import {
	type DesktopWorkerOrganization,
	eligibleWorkersWhere,
	isRemoteStep,
	LEASE_MS,
	ORG_PREFERENCE_MS,
	POLL_INTERVAL_MS,
	WORKER_KEY_PREFIX,
	WORKER_PROTOCOL,
	type WorkerDiagnostics,
	type WorkerHello,
	type WorkerHelloResponse,
	type WorkerPoll,
	type WorkerPollResponse,
	type WorkerTask,
} from "@postpin-io/shared/processing";
import { abortMultipartUpload, completeMultipartUpload } from "@postpin-io/shared/storage";
import { prisma } from "./database.ts";
import { s3Client, s3PresignClient } from "./storage.ts";
import { accessibleExports } from "./org-access.ts";
import { pluginMemberships } from "./plugin-access.ts";

/** Who calls the runner API: a key (headless, Docker) or a signed in PostPin Desktop */
export type WorkerPrincipal =
	{ kind: "key"; keyId: string; organizationId: string | null } | { kind: "user"; userId: string };

/** Presigned URLs for remote workers: a transcode of a long film takes hours */
const URL_TTL_S = 12 * 60 * 60;
/**
 * The organizations where the user uploads, and so may offer their PostPin Desktop as a worker:
 * where they may use the plugins (roles.ts, `mayUsePluginsIn`), not where they only review
 */
async function uploaderOrganizationIds(userId: string) {
	return (await pluginMemberships(userId)).map((m) => m.organizationId);
}

// ─── keys ───────────────────────────────────────────────────────────────────

export const hashWorkerKey = (secret: string) => createHash("sha256").update(secret).digest("hex");

/** A new key; only its hash is stored, the secret is shown once */
export async function createWorkerKey(a: {
	name: string;
	organizationId: string | null;
	createdById: string;
}) {
	const name = a.name.trim();
	if (!name || name.length > 100) error(400, "The name must have 1 to 100 characters");
	const secret = WORKER_KEY_PREFIX + randomBytes(32).toString("base64url");
	const key = await prisma.workerKey.create({
		data: {
			name,
			organizationId: a.organizationId,
			createdById: a.createdById,
			hash: hashWorkerKey(secret),
			prefix: secret.slice(0, WORKER_KEY_PREFIX.length + 6),
		},
		select: { id: true },
	});
	return { id: key.id, secret };
}

/** The caller of the runner API, from its key or its session; throws 401 */
export async function authenticateWorker(
	authorization: string | undefined,
	locals: App.Locals,
): Promise<WorkerPrincipal> {
	const bearer = authorization?.match(/^Bearer\s+(\S+)$/i)?.[1];
	if (bearer?.startsWith(WORKER_KEY_PREFIX)) {
		const key = await prisma.workerKey.findUnique({
			where: { hash: hashWorkerKey(bearer) },
			select: { id: true, organizationId: true, lastUsedAt: true },
		});
		if (!key) error(401, "Unknown or deleted worker key");
		// once a minute is enough for the lists
		if (!key.lastUsedAt || key.lastUsedAt.getTime() < Date.now() - 60_000) {
			await prisma.workerKey.update({ where: { id: key.id }, data: { lastUsedAt: new Date() } });
		}
		return { kind: "key", keyId: key.id, organizationId: key.organizationId };
	}
	if (locals.user && locals.session) return { kind: "user", userId: locals.user.id };
	error(401, "Sign in or use a worker key");
}

// ─── hello ──────────────────────────────────────────────────────────────────

const WORKER_ID = /^[A-Za-z0-9_-]{8,64}$/;

/** The organizations a user may offer their PostPin Desktop for, of those asked */
async function desktopOrganizations(userId: string, asked: string[]) {
	if (asked.length === 0) return [];
	const uploads = new Set(await uploaderOrganizationIds(userId));
	const organizations = await prisma.organization.findMany({
		where: { id: { in: asked.filter((id) => uploads.has(id)) }, allowDesktopWorkers: true },
		select: { id: true },
	});
	return organizations.map((o) => o.id);
}

const RUNTIMES: readonly WorkerDiagnostics["runtime"][] = ["docker", "program", "desktop"];

/** A worker's diagnostics, cut to sizes the lists can show; null for none or nonsense */
export function cleanDiagnostics(d: WorkerDiagnostics | undefined): WorkerDiagnostics | null {
	if (!d || !RUNTIMES.includes(d.runtime)) return null;
	const text = (value: unknown, max = 120) => String(value ?? "").slice(0, max);
	const count = (value: unknown) => {
		const n = Math.trunc(Number(value));
		return Number.isFinite(n) && n > 0 ? n : 0;
	};
	return {
		runtime: d.runtime,
		os: text(d.os),
		arch: text(d.arch, 20),
		cpu: text(d.cpu),
		cores: count(d.cores),
		memory: count(d.memory),
		ffmpeg: text(d.ffmpeg, 40),
		gpus: (d.gpus ?? []).slice(0, 8).map((g) => text(g)),
		hardware: (d.hardware ?? []).slice(0, 8).map((a) => ({
			encoder: text(a.encoder, 40),
			...(a.device && { device: text(a.device, 60) }),
			works: a.works === true,
			...(a.error && { error: text(a.error, 300) }),
		})),
	};
}

/** Registers the worker or updates what it can; its id must stay with its key or user */
export async function hello(
	principal: WorkerPrincipal,
	body: WorkerHello,
): Promise<WorkerHelloResponse> {
	if (!WORKER_ID.test(body.workerId)) error(400, "Invalid worker id");
	const owner =
		principal.kind === "key"
			? { keyId: principal.keyId, userId: null }
			: { keyId: null, userId: principal.userId };
	const existing = await prisma.processingWorker.findUnique({
		where: { id: body.workerId },
		select: { keyId: true, userId: true },
	});
	if (existing && (existing.keyId !== owner.keyId || existing.userId !== owner.userId)) {
		error(409, "This worker id belongs to another key or user");
	}
	const organizationIds =
		principal.kind === "user"
			? await desktopOrganizations(principal.userId, body.organizationIds ?? [])
			: [];
	const data = {
		name: body.name.slice(0, 100) || "Worker",
		version: body.version.slice(0, 40),
		protocol: body.protocol,
		platform: body.platform.slice(0, 40),
		steps: body.steps.filter(isRemoteStep),
		encoders: body.encoders.slice(0, 10).map((e) => e.slice(0, 40)),
		concurrency: Math.min(Math.max(Math.trunc(body.concurrency) || 1, 1), 16),
		// Prisma.DbNull: a worker from before diagnostics clears what an earlier one sent
		diagnostics:
			(cleanDiagnostics(body.diagnostics) as Prisma.InputJsonValue | null) ?? Prisma.DbNull,
		organizationIds,
		lastSeenAt: new Date(),
		stopped: false,
	};
	await prisma.processingWorker.upsert({
		where: { id: body.workerId },
		create: { id: body.workerId, ...owner, ...data },
		update: data,
	});
	return {
		serverVersion: version,
		protocol: WORKER_PROTOCOL,
		compatible: body.protocol === WORKER_PROTOCOL,
		pollIntervalMs: POLL_INTERVAL_MS,
		scope: await scopeOf(principal),
		...(principal.kind === "user" && { organizationIds }),
	};
}

/** The organizations where the user uploads, for PostPin Desktop's worker settings */
export async function desktopWorkerOrganizations(
	principal: WorkerPrincipal,
): Promise<DesktopWorkerOrganization[]> {
	if (principal.kind !== "user") error(403, "Only PostPin Desktop offers itself per organization");
	const organizations = await prisma.organization.findMany({
		where: { id: { in: await uploaderOrganizationIds(principal.userId) } },
		select: { id: true, name: true, allowDesktopWorkers: true },
		orderBy: { name: "asc" },
	});
	return organizations.map((o) => ({
		id: o.id,
		name: o.name,
		allowed: o.allowDesktopWorkers,
	}));
}

async function scopeOf(principal: WorkerPrincipal): Promise<WorkerHelloResponse["scope"]> {
	if (principal.kind === "user") return { kind: "desktop" };
	if (!principal.organizationId) return { kind: "instance" };
	const org = await prisma.organization.findUnique({
		where: { id: principal.organizationId },
		select: { name: true },
	});
	return { kind: "organization", name: org?.name ?? "" };
}

/** The worker, which must belong to the caller */
async function ownWorker(principal: WorkerPrincipal, workerId: string | undefined) {
	if (!workerId) error(400, "The X-PostPin-Worker header is missing");
	const worker = await prisma.processingWorker.findUnique({ where: { id: workerId } });
	const owned =
		worker &&
		(principal.kind === "key"
			? worker.keyId === principal.keyId
			: worker.userId === principal.userId);
	if (!owned) error(404, "Unknown worker, say hello first");
	return worker;
}

type Worker = Awaited<ReturnType<typeof ownWorker>>;

// ─── poll: heartbeat, leases, claims ────────────────────────────────────────

export async function poll(
	principal: WorkerPrincipal,
	workerId: string | undefined,
	body: WorkerPoll,
): Promise<WorkerPollResponse> {
	const worker = await ownWorker(principal, workerId);
	const now = new Date();
	const compatible = worker.protocol === WORKER_PROTOCOL;
	await prisma.processingWorker.update({
		where: { id: worker.id },
		data: { lastSeenAt: now, paused: body.paused ?? false, stopped: body.stopping === true },
	});

	if (body.release?.length) await release(worker.id, body.release);

	// renews the leases of what it still holds; the rest it lost
	await prisma.processingTask.updateMany({
		where: { id: { in: body.taskIds }, workerId: worker.id, status: "CLAIMED" },
		data: { leaseUntil: new Date(now.getTime() + LEASE_MS) },
	});
	for (const { stepId, fraction } of body.progress ?? []) {
		await prisma.processingStep.updateMany({
			where: { id: stepId, task: { workerId: worker.id, status: "CLAIMED" } },
			data: { progress: Math.min(Math.max(fraction, 0), 1) },
		});
	}

	const capacity = Math.min(Math.max(Math.trunc(body.capacity) || 0, 0), worker.concurrency);
	if (compatible && !body.paused && capacity > 0) await claim(principal, worker, capacity, now);

	const held = await prisma.processingTask.findMany({
		where: { workerId: worker.id, status: "CLAIMED" },
		select: {
			id: true,
			mediaId: true,
			steps: {
				where: { status: "PENDING" },
				select: { id: true, name: true, input: true, outputs: true },
				orderBy: { createdAt: "asc" },
			},
		},
	});
	// a step it can't run goes to the server instead of waiting for it forever
	const unsupported = held.flatMap((t) => t.steps).filter((s) => !worker.steps.includes(s.name));
	if (unsupported.length > 0) {
		await prisma.processingStep.updateMany({
			where: { id: { in: unsupported.map((s) => s.id) } },
			data: { status: "FAILED", error: "The remote worker can't run this step" },
		});
		await Promise.all(unsupported.map((s) => promoteStepJob(s.id)));
	}
	const heldIds = new Set(held.map((t) => t.id));
	return {
		tasks: held.map((t): WorkerTask => ({
			id: t.id,
			mediaId: t.mediaId,
			steps: t.steps
				.filter((s) => worker.steps.includes(s.name) && isRemoteStep(s.name))
				.map((s) => ({
					id: s.id,
					name: s.name as WorkerTask["steps"][number]["name"],
					// the step's column also keeps what only the server's apply needs
					input: (s.input as { input?: unknown } | null)?.input ?? null,
					outputs: s.outputs,
				})),
		})),
		lost: body.taskIds.filter((id) => !heldIds.has(id)),
		compatible,
	};
}

/**
 * Gives tasks back. With steps still to do (shutting down), the server runs them; without
 * (nothing came for a while), the next step may go to a remote worker again.
 */
async function release(workerId: string, taskIds: string[]) {
	const tasks = await prisma.processingTask.findMany({
		where: { id: { in: taskIds }, workerId, status: "CLAIMED" },
		select: { id: true, steps: { where: { status: { in: ["PENDING", "RUNNING"] } } } },
	});
	for (const task of tasks) {
		const busy = task.steps.length > 0;
		await prisma.processingTask.updateMany({
			where: { id: task.id, workerId, status: "CLAIMED" },
			data: { status: busy ? "LOCAL" : "RELEASED", workerId: null, leaseUntil: null },
		});
		if (busy) {
			await prisma.processingStep.updateMany({
				where: { taskId: task.id, status: { in: ["PENDING", "RUNNING"] } },
				data: { status: "FAILED", error: "The remote worker gave it back" },
			});
			await Promise.all(task.steps.map((s) => promoteStepJob(s.id)));
		}
	}
}

/** Claims up to `capacity` waiting media the worker may work on, oldest first */
async function claim(principal: WorkerPrincipal, worker: Worker, capacity: number, now: Date) {
	const scope: Prisma.ProcessingTaskWhereInput =
		principal.kind === "key"
			? principal.organizationId
				? { organizationId: principal.organizationId }
				: {}
			: {
					organizationId: {
						in: await desktopOrganizations(worker.userId!, worker.organizationIds),
					},
				};
	const candidates = await prisma.processingTask.findMany({
		where: { status: "PENDING", ...scope },
		orderBy: { pendingSince: "asc" },
		take: capacity * 10,
		select: { id: true, mediaId: true, organizationId: true, pendingSince: true },
	});

	const ownWorkersOnline = new Map<string, boolean>();
	let claimed = 0;
	for (const task of candidates) {
		if (claimed >= capacity) break;
		if (principal.kind === "key" && !principal.organizationId) {
			// an org's own workers get its media first
			const young = task.pendingSince.getTime() > now.getTime() - ORG_PREFERENCE_MS;
			if (young) {
				if (!ownWorkersOnline.has(task.organizationId)) {
					const org = await prisma.organization.findUnique({
						where: { id: task.organizationId },
						select: { allowDesktopWorkers: true },
					});
					const count = await prisma.processingWorker.count({
						where: eligibleWorkersWhere({
							organizationId: task.organizationId,
							allowDesktop: org?.allowDesktopWorkers ?? false,
							own: true,
							now,
						}),
					});
					ownWorkersOnline.set(task.organizationId, count > 0);
				}
				if (ownWorkersOnline.get(task.organizationId)) continue;
			}
		}
		if (principal.kind === "user" && !(await userMaySeeMedia(principal.userId, task))) continue;
		const { count } = await prisma.processingTask.updateMany({
			where: { id: task.id, status: "PENDING" },
			data: {
				status: "CLAIMED",
				workerId: worker.id,
				leaseUntil: new Date(now.getTime() + LEASE_MS),
			},
		});
		claimed += count;
	}
}

/** A PostPin Desktop only gets media its user may see */
async function userMaySeeMedia(userId: string, task: { mediaId: string; organizationId: string }) {
	const member = await prisma.member.findUnique({
		where: { organizationId_userId: { organizationId: task.organizationId, userId } },
		select: { id: true, organizationId: true, role: true },
	});
	if (!member) return false;
	const count = await prisma.export.count({
		where: { mediaId: task.mediaId, ...accessibleExports(member) },
	});
	return count > 0;
}

// ─── steps ──────────────────────────────────────────────────────────────────

/** A step of a media the worker holds */
async function ownStep(principal: WorkerPrincipal, workerId: string | undefined, stepId: string) {
	const worker = await ownWorker(principal, workerId);
	const step = await prisma.processingStep.findUnique({
		where: { id: stepId },
		include: { task: { select: { workerId: true, status: true, mediaId: true } } },
	});
	if (!step || step.task.workerId !== worker.id || step.task.status !== "CLAIMED") {
		error(404, "Not one of your steps (any more)");
	}
	return step;
}

export async function startStep(
	principal: WorkerPrincipal,
	workerId: string | undefined,
	stepId: string,
) {
	const step = await ownStep(principal, workerId, stepId);
	if (step.status !== "PENDING" && step.status !== "RUNNING") {
		error(409, "The step is done already");
	}
	await prisma.processingStep.update({ where: { id: step.id }, data: { status: "RUNNING" } });
}

type SourceRef = { kind: "original" } | { kind: "proxy"; proxyId: string };

/** A presigned URL for what the step reads; only its own source */
export async function stepSource(
	principal: WorkerPrincipal,
	workerId: string | undefined,
	stepId: string,
	source: SourceRef,
): Promise<{ url: string }> {
	const step = await ownStep(principal, workerId, stepId);
	const expected = (step.input as { input?: { source?: SourceRef } }).input?.source;
	const same =
		expected?.kind === source.kind &&
		(source.kind === "original" || (expected as { proxyId: string }).proxyId === source.proxyId);
	if (!same) error(403, "The step doesn't read this");
	const { mediaId } = step.task;
	const key =
		source.kind === "original"
			? (await prisma.media.findUnique({ where: { id: mediaId }, select: { id: true } })) &&
				`${mediaId}/original`
			: (await prisma.mediaFile.count({ where: { id: source.proxyId, proxyOfId: mediaId } })) > 0 &&
				`${mediaId}/proxy-${source.proxyId}`;
	if (!key) error(404, "The file is gone");
	const url = await getSignedUrl(
		s3PresignClient,
		new GetObjectCommand({ Bucket: env.S3_BUCKET, Key: key }),
		{ expiresIn: URL_TTL_S },
	);
	return { url };
}

async function ownOutput(
	principal: WorkerPrincipal,
	workerId: string | undefined,
	stepId: string,
	key: string,
) {
	const step = await ownStep(principal, workerId, stepId);
	if (step.status !== "RUNNING") error(409, "Start the step first");
	if (!step.outputs.includes(key)) error(403, "The step doesn't store this");
	return step;
}

/** A presigned PUT for a small file (an image) */
export async function stepUploadUrl(
	principal: WorkerPrincipal,
	workerId: string | undefined,
	stepId: string,
	key: string,
	contentType: string,
): Promise<{ url: string }> {
	await ownOutput(principal, workerId, stepId, key);
	const url = await getSignedUrl(
		s3PresignClient,
		new PutObjectCommand({ Bucket: env.S3_BUCKET, Key: key, ContentType: contentType }),
		{ expiresIn: URL_TTL_S },
	);
	return { url };
}

/** A multipart upload for a large file whose size isn't known yet (a proxy while it encodes) */
export async function stepMultipartStart(
	principal: WorkerPrincipal,
	workerId: string | undefined,
	stepId: string,
	key: string,
	contentType: string,
): Promise<{ uploadId: string }> {
	await ownOutput(principal, workerId, stepId, key);
	const { UploadId } = await s3Client.send(
		new CreateMultipartUploadCommand({ Bucket: env.S3_BUCKET, Key: key, ContentType: contentType }),
	);
	if (!UploadId) throw new Error("S3 did not return an upload id");
	return { uploadId: UploadId };
}

export async function stepMultipartParts(
	principal: WorkerPrincipal,
	workerId: string | undefined,
	stepId: string,
	body: { key: string; uploadId: string; partNumbers: number[] },
): Promise<{ parts: { partNumber: number; url: string }[] }> {
	await ownOutput(principal, workerId, stepId, body.key);
	if (body.partNumbers.length > 100 || body.partNumbers.some((n) => !(n >= 1 && n <= 10_000))) {
		error(400, "Part numbers from 1 to 10000, at most 100 at a time");
	}
	const parts = await Promise.all(
		body.partNumbers.map(async (partNumber) => ({
			partNumber,
			url: await getSignedUrl(
				s3PresignClient,
				new UploadPartCommand({
					Bucket: env.S3_BUCKET,
					Key: body.key,
					UploadId: body.uploadId,
					PartNumber: partNumber,
				}),
				{ expiresIn: URL_TTL_S },
			),
		})),
	);
	return { parts };
}

/** The S3Object helpers want a media and type; the worker's keys are already full keys */
const rawObject = (key: string) => {
	const [mediaId, ...rest] = key.split("/");
	return { mediaId: mediaId!, type: rest.join("/") } as unknown as Parameters<
		typeof completeMultipartUpload
	>[2];
};

export async function stepMultipartComplete(
	principal: WorkerPrincipal,
	workerId: string | undefined,
	stepId: string,
	body: { key: string; uploadId: string; parts: { partNumber: number; etag: string }[] },
): Promise<void> {
	await ownOutput(principal, workerId, stepId, body.key);
	await completeMultipartUpload(s3Client, env, rawObject(body.key), body.uploadId, body.parts);
}

export async function stepMultipartAbort(
	principal: WorkerPrincipal,
	workerId: string | undefined,
	stepId: string,
	body: { key: string; uploadId: string },
): Promise<void> {
	await ownOutput(principal, workerId, stepId, body.key);
	await abortMultipartUpload(s3Client, env, rawObject(body.key), body.uploadId).catch(() => {});
}

/** The result; the server's job wakes up and stores it (checking it first) */
export async function completeStep(
	principal: WorkerPrincipal,
	workerId: string | undefined,
	stepId: string,
	result: unknown,
): Promise<void> {
	const step = await ownStep(principal, workerId, stepId);
	if (step.status !== "RUNNING") error(409, "Start the step first");
	const size = JSON.stringify(result ?? null).length;
	if (size > 5 * 1024 * 1024) error(413, "The result is too large");
	await prisma.processingStep.update({
		where: { id: step.id },
		data: {
			status: "COMPLETED",
			result: (result ?? null) as Prisma.InputJsonValue,
			progress: 1,
		},
	});
	await promoteStepJob(step.id);
}

/** The step failed remotely: the server runs it */
export async function failStep(
	principal: WorkerPrincipal,
	workerId: string | undefined,
	stepId: string,
	message: string,
): Promise<void> {
	const step = await ownStep(principal, workerId, stepId);
	if (step.status === "COMPLETED") error(409, "The step is done already");
	await prisma.processingStep.update({
		where: { id: step.id },
		data: { status: "FAILED", error: message.slice(0, 2000) },
	});
	await promoteStepJob(step.id);
}

// ─── waking the server's job ────────────────────────────────────────────────

const queues = new Map<string, ReturnType<typeof getQueue>>();

/** The job checks its step every few seconds anyway; this saves the wait */
async function promoteStepJob(stepId: string) {
	if (building) return;
	try {
		const step = await prisma.processingStep.findUnique({
			where: { id: stepId },
			select: { jobKey: true },
		});
		if (!step) return;
		const separator = step.jobKey.indexOf(":");
		const queueName = step.jobKey.slice(0, separator) as QueueName;
		if (!Object.values(Queues).includes(queueName)) return;
		let queue = queues.get(queueName);
		if (!queue) {
			queue = getQueue(queueName, env);
			queues.set(queueName, queue);
		}
		const job = await Job.fromId(queue as never, step.jobKey.slice(separator + 1));
		await job?.promote();
	} catch {
		// not delayed (any more): it picks the result up on its own
	}
}

// ─── for the settings pages ─────────────────────────────────────────────────

export interface WorkerListEntry {
	id: string;
	name: string;
	kind: "key" | "desktop";
	keyName: string | null;
	userName: string | null;
	version: string;
	platform: string;
	encoders: string[];
	concurrency: number;
	/** null: a worker from before diagnostics */
	diagnostics: WorkerDiagnostics | null;
	online: boolean;
	paused: boolean;
	compatible: boolean;
	lastSeenAt: Date;
	/** the media it works on now */
	tasks: number;
	/** the organizations it processes for; null: every one (an instance key) */
	organizations: string[] | null;
}

/**
 * Workers of the instance keys (organizationId null), of an organization (its keys and the
 * Desktops offered to it), or every worker connected to this server ("all", for the admins)
 */
export async function listWorkers(scope: { organizationId: string | null } | "all") {
	const where: Prisma.ProcessingWorkerWhereInput =
		scope === "all"
			? {}
			: scope.organizationId === null
				? { key: { organizationId: null } }
				: {
						OR: [
							{ key: { organizationId: scope.organizationId } },
							{ userId: { not: null }, organizationIds: { has: scope.organizationId } },
						],
					};
	const workers = await prisma.processingWorker.findMany({
		where,
		orderBy: { lastSeenAt: "desc" },
		include: {
			key: { select: { name: true, organization: { select: { name: true } } } },
			user: { select: { name: true } },
			_count: { select: { tasks: { where: { status: "CLAIMED" } } } },
		},
	});
	const desktopOrgIds = [...new Set(workers.flatMap((w) => (w.keyId ? [] : w.organizationIds)))];
	const orgNames = new Map(
		(
			await prisma.organization.findMany({
				where: { id: { in: desktopOrgIds } },
				select: { id: true, name: true },
			})
		).map((o) => [o.id, o.name]),
	);
	const organizationsOf = (w: (typeof workers)[number]) => {
		if (w.key) return w.key.organization ? [w.key.organization.name] : null;
		return w.organizationIds.flatMap((id) => orgNames.get(id) ?? []);
	};
	const onlineSince = Date.now() - 60_000;
	return workers.map((w): WorkerListEntry => ({
		id: w.id,
		name: w.name,
		kind: w.keyId ? "key" : "desktop",
		keyName: w.key?.name ?? null,
		userName: w.user?.name ?? null,
		version: w.version,
		platform: w.platform,
		encoders: w.encoders,
		concurrency: w.concurrency,
		diagnostics: w.diagnostics as WorkerDiagnostics | null,
		online: !w.stopped && w.lastSeenAt.getTime() >= onlineSince,
		paused: w.paused,
		compatible: w.protocol === WORKER_PROTOCOL,
		lastSeenAt: w.lastSeenAt,
		tasks: w._count.tasks,
		organizations: organizationsOf(w),
	}));
}

export async function listWorkerKeys(scope: { organizationId: string | null }) {
	return prisma.workerKey.findMany({
		where: { organizationId: scope.organizationId },
		orderBy: { createdAt: "desc" },
		select: {
			id: true,
			name: true,
			prefix: true,
			createdAt: true,
			lastUsedAt: true,
			createdBy: { select: { name: true } },
			_count: { select: { workers: true } },
		},
	});
}

/** Deleting a key disconnects its workers; their media go back to the server */
export async function deleteWorkerKey(id: string, scope: { organizationId: string | null }) {
	const key = await prisma.workerKey.findFirst({
		where: { id, organizationId: scope.organizationId },
		select: { id: true, workers: { select: { id: true } } },
	});
	if (!key) error(404, "Key not found");
	for (const worker of key.workers) {
		const held = await prisma.processingTask.findMany({
			where: { workerId: worker.id, status: "CLAIMED" },
			select: { id: true },
		});
		await release(
			worker.id,
			held.map((t) => t.id),
		);
	}
	await prisma.workerKey.delete({ where: { id: key.id } });
}
