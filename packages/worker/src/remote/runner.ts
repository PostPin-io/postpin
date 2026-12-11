// The remote worker's loop: say hello, poll, run the steps of the media it holds, report back.
// Each poll is the heartbeat that keeps its leases. A media it holds stays with it for
// TASK_LINGER_MS after its last step, so the steps that follow (thumbnail after probe, …) come to
// the same machine; then it is given back. Shared by the headless worker and PostPin Desktop.
import {
	POLL_INTERVAL_MS,
	TASK_LINGER_MS,
	WORKER_PROTOCOL,
	type WorkerDiagnostics,
	type WorkerHelloResponse,
	type WorkerStep,
	type WorkerTask,
} from "@postpin-io/shared/processing";
import type { H264Encoder } from "@postpin-io/shared/media/hls";
import { runStep, STEP_NAMES, type StepContext, type StepName } from "../executor/steps.ts";
import { isRetryable, RunnerApi, RunnerApiError, type WorkerAuth } from "./api.ts";
import { RateLimiter, upload } from "./upload.ts";

export interface RunnerOptions {
	serverUrl: string;
	auth: WorkerAuth;
	workerId: string;
	/** shown in the worker lists, e.g. the host name */
	name: string;
	version: string;
	platform: string;
	/** working encoders, best first (see machine.ts) */
	encoders: H264Encoder[];
	/** media at once */
	concurrency: number;
	/** PostPin Desktop: the organizations it is offered for */
	organizationIds?: string[];
	/** what the machine is, shown in the server's lists of workers (see machineDiagnostics) */
	diagnostics?: WorkerDiagnostics;
	/** upload limit in bytes per second, 0 for none */
	uploadLimit?: number;
	/** PostPin Desktop on battery: keeps its media, takes no new ones */
	isPaused?: () => boolean;
	log?: (message: string) => void;
	/** the server speaks another protocol; the headless worker updates itself here */
	onIncompatible?: (hello: WorkerHelloResponse) => void;
	onHello?: (hello: WorkerHelloResponse) => void;
	/** what runs a step; the executor's runStep unless a test replaces it */
	run?: (name: StepName, input: unknown, ctx: StepContext) => Promise<unknown>;
	fetch?: typeof fetch;
}

interface HeldTask {
	id: string;
	mediaId: string;
	/** steps running now */
	running: Set<string>;
	/** when its last step ended (or it was claimed) */
	idleSince: number;
	lost: boolean;
}

export interface RunnerStatus {
	state: "starting" | "running" | "incompatible" | "stopping" | "stopped";
	/** the last error talking to the server, null after a poll that worked */
	problem: string | null;
	tasks: { id: string; mediaId: string; steps: { id: string; name: string; progress: number }[] }[];
	scope?: WorkerHelloResponse["scope"];
	serverVersion?: string;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export class Runner {
	readonly api: RunnerApi;
	private readonly limiter: RateLimiter;
	private readonly tasks = new Map<string, HeldTask>();
	/** every step it started, so a poll listing it again doesn't start it twice */
	private readonly started = new Set<string>();
	private readonly steps = new Map<string, { name: string; taskId: string; progress: number }>();
	private readonly toRelease = new Set<string>();
	private stopping = false;
	private loop: Promise<void> | null = null;
	private wake: (() => void) | null = null;
	private pollIntervalMs = POLL_INTERVAL_MS;
	private state: RunnerStatus["state"] = "starting";
	private problem: string | null = null;
	private hello: WorkerHelloResponse | undefined;
	private readonly log: (message: string) => void;

	constructor(private readonly options: RunnerOptions) {
		this.api = new RunnerApi(options.serverUrl, options.auth, options.workerId, options.fetch);
		this.limiter = new RateLimiter(options.uploadLimit ?? 0);
		this.log = options.log ?? ((message) => console.log(message));
	}

	/** Changes the upload limit while running (PostPin Desktop's settings) */
	setUploadLimit(bytesPerSecond: number) {
		this.limiter.bytesPerSecond = bytesPerSecond;
	}

	status(): RunnerStatus {
		return {
			state: this.state,
			problem: this.problem,
			tasks: [...this.tasks.values()].map((task) => ({
				id: task.id,
				mediaId: task.mediaId,
				steps: [...this.steps.entries()]
					.filter(([, step]) => step.taskId === task.id)
					.map(([id, step]) => ({ id, name: step.name, progress: step.progress })),
			})),
			...(this.hello && { scope: this.hello.scope, serverVersion: this.hello.serverVersion }),
		};
	}

	start(): Promise<void> {
		this.loop ??= this.run();
		return this.loop;
	}

	/**
	 * Stops taking media, lets running steps finish for up to `graceMs`, then gives every media
	 * back; the server runs what is left
	 */
	async stop(graceMs = 20_000): Promise<void> {
		if (this.stopping) return this.loop ?? undefined;
		this.stopping = true;
		this.state = "stopping";
		this.wake?.();
		const deadline = Date.now() + graceMs;
		// the loop's poll in flight must land before the last one, which signs off
		await this.loop;
		while (this.busy() && Date.now() < deadline) await sleep(250);
		for (const id of this.tasks.keys()) this.toRelease.add(id);
		await this.api
			.poll({ capacity: 0, taskIds: [], release: [...this.toRelease], stopping: true })
			.catch((err: unknown) => this.log(`Giving the media back failed: ${String(err)}`));
		this.tasks.clear();
		this.state = "stopped";
	}

	private busy() {
		return [...this.tasks.values()].some((t) => t.running.size > 0);
	}

	private async sayHello(): Promise<boolean> {
		const o = this.options;
		const hello = await this.api.hello({
			workerId: o.workerId,
			name: o.name,
			version: o.version,
			protocol: WORKER_PROTOCOL,
			platform: o.platform,
			steps: STEP_NAMES,
			encoders: o.encoders,
			concurrency: o.concurrency,
			...(o.organizationIds && { organizationIds: o.organizationIds }),
			...(o.diagnostics && { diagnostics: o.diagnostics }),
		});
		this.hello = hello;
		this.pollIntervalMs = hello.pollIntervalMs || POLL_INTERVAL_MS;
		o.onHello?.(hello);
		if (!hello.compatible) {
			this.state = "incompatible";
			this.log(
				`The server speaks protocol ${hello.protocol}, this worker ${WORKER_PROTOCOL}: ` +
					`update it to ${hello.serverVersion}`,
			);
			o.onIncompatible?.(hello);
			return false;
		}
		this.state = "running";
		const scope =
			hello.scope.kind === "organization" ? `organization ${hello.scope.name}` : hello.scope.kind;
		this.log(`Connected to ${o.serverUrl} (${scope}) with ${o.encoders[0]}`);
		return true;
	}

	private async run() {
		let backoff = 1000;
		let greeted = false;
		while (!this.stopping) {
			try {
				if (!greeted) {
					greeted = await this.sayHello();
					if (!greeted) {
						// keeps asking: the server may get updated, or this worker
						await this.pause(60_000);
						continue;
					}
				}
				await this.pollOnce();
				this.problem = null;
				backoff = 1000;
				await this.pause(this.pollIntervalMs);
			} catch (err) {
				this.problem = err instanceof Error ? err.message : String(err);
				if (!isRetryable(err)) {
					// e.g. the key was deleted (401) or the worker belongs to someone else (403)
					this.log(`The server refused this worker: ${this.problem}`);
					if (err instanceof RunnerApiError && err.status === 401) greeted = false;
					await this.pause(60_000);
				} else {
					this.log(`Cannot reach the server: ${this.problem}`);
					await this.pause(backoff);
					backoff = Math.min(backoff * 2, 60_000);
				}
			}
		}
	}

	/** Waits, unless stop() or a finished step wakes it earlier */
	private pause(ms: number) {
		return new Promise<void>((resolve) => {
			const timer = setTimeout(done, ms);
			function done() {
				clearTimeout(timer);
				resolve();
			}
			this.wake = done;
		}).finally(() => (this.wake = null));
	}

	private async pollOnce() {
		const now = Date.now();
		for (const task of this.tasks.values()) {
			if (task.running.size === 0 && now - task.idleSince > TASK_LINGER_MS) {
				this.toRelease.add(task.id);
			}
		}
		const release = [...this.toRelease];
		const held = [...this.tasks.keys()].filter((id) => !this.toRelease.has(id));
		const paused = this.options.isPaused?.() ?? false;
		const response = await this.api.poll({
			capacity: paused ? 0 : Math.max(0, this.options.concurrency - held.length),
			taskIds: held,
			progress: [...this.steps.entries()].map(([stepId, s]) => ({
				stepId,
				fraction: s.progress,
			})),
			paused,
			...(release.length > 0 && { release }),
		});
		for (const id of release) {
			this.tasks.delete(id);
			this.toRelease.delete(id);
		}
		if (!response.compatible) {
			this.state = "incompatible";
			return;
		}
		for (const id of response.lost) {
			const task = this.tasks.get(id);
			if (!task) continue;
			// its steps keep running until ffmpeg ends; the server ignores what they report
			task.lost = true;
			this.tasks.delete(id);
			// done (the server closed it), or the lease ran out
			this.log(`Media ${task.mediaId} is no longer ours`);
		}
		for (const task of response.tasks) this.take(task);
	}

	private take(task: WorkerTask) {
		let held = this.tasks.get(task.id);
		if (!held) {
			held = {
				id: task.id,
				mediaId: task.mediaId,
				running: new Set(),
				idleSince: Date.now(),
				lost: false,
			};
			this.tasks.set(task.id, held);
			this.log(`Took media ${task.mediaId}`);
		}
		for (const step of task.steps) {
			if (this.started.has(step.id)) continue;
			this.started.add(step.id);
			void this.runStep(held, step);
		}
	}

	private async runStep(task: HeldTask, step: WorkerStep) {
		task.running.add(step.id);
		this.steps.set(step.id, { name: step.name, taskId: task.id, progress: 0 });
		const began = Date.now();
		try {
			await this.api.start(step.id);
		} catch (err) {
			task.running.delete(step.id);
			this.steps.delete(step.id);
			this.log(`Cannot start ${step.name} of ${task.mediaId}: ${String(err)}`);
			return;
		}
		const ctx: StepContext = {
			source: async (ref) => (await this.api.source(step.id, ref)).url,
			put: (key, body, contentType) =>
				upload({ api: this.api, stepId: step.id, limiter: this.limiter }, key, body, contentType),
			progress: (fraction) => {
				const s = this.steps.get(step.id);
				if (s) s.progress = fraction;
			},
			encoder: this.options.encoders[0] ?? "libx264",
		};
		try {
			const run =
				this.options.run ??
				((name: StepName, input: unknown, c: StepContext) =>
					runStep(name, input as Parameters<typeof runStep>[1], c));
			const result = await run(step.name, step.input, ctx);
			if (!task.lost) await this.api.complete(step.id, result ?? null);
			const seconds = ((Date.now() - began) / 1000).toFixed(1);
			this.log(`${step.name} of ${task.mediaId} done in ${seconds} s`);
		} catch (err) {
			const message = err instanceof Error ? err.message : String(err);
			this.log(`${step.name} of ${task.mediaId} failed: ${message}`);
			if (!task.lost) {
				await this.api
					.fail(step.id, message.slice(0, 2000))
					.catch((e: unknown) => this.log(`Reporting the failure failed: ${String(e)}`));
			}
		} finally {
			task.running.delete(step.id);
			task.idleSince = Date.now();
			this.steps.delete(step.id);
			// the next poll brings the steps that follow without waiting a whole interval
			this.wake?.();
		}
	}
}
