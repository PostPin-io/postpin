// Remote workers: PostPin Desktop or the headless worker run media steps for the server. The server
// hands out whole media (ProcessingTask) and their steps over the runner API (/api/worker/v1). The
// server's worker decides per BullMQ job whether a remote worker gets it, see the worker's
// lib/delegation.ts. Shared by the server, the worker and PostPin Desktop.
import type { Prisma } from "../db/index.ts";

/** Version of the runner API. A worker speaking another one gets no work, only "update" */
export const WORKER_PROTOCOL = 1;

/** Prefix of worker keys, so they are recognizable (and found by secret scanners) */
export const WORKER_KEY_PREFIX = "ppw_";

/** How often a worker polls; each poll is its heartbeat and renews its tasks' leases */
export const POLL_INTERVAL_MS = 5_000;
/** A worker counts as online while its last poll is younger than this */
export const ONLINE_WINDOW_MS = 60_000;
/** A task's lease: a worker that stops polling loses its media after this */
export const LEASE_MS = 90_000;
/**
 * An org's own workers get its media first: an instance worker only takes them after this, or
 * right away when none of the org's workers is online
 */
export const ORG_PREFERENCE_MS = 30_000;
/** Default of REMOTE_WORKER_TIMEOUT: unclaimed this long, the server's worker takes over */
export const DEFAULT_REMOTE_WORKER_TIMEOUT_S = 120;
/** A worker keeps a media this long after its last step, for the steps that follow */
export const TASK_LINGER_MS = 60_000;
/** The server checks a delegated job's step this often */
export const STEP_RECHECK_MS = 5_000;

/** The steps remote workers may run; the names are the BullMQ job names */
export const REMOTE_STEPS = [
	"transcode",
	"probe",
	"thumbnail",
	"seekSprites",
	"movieBarcode",
	"sceneDetect",
	"shotThumbnails",
] as const;
export type RemoteStepName = (typeof REMOTE_STEPS)[number];

export const isRemoteStep = (name: string): name is RemoteStepName =>
	(REMOTE_STEPS as readonly string[]).includes(name);

/**
 * The workers that may work on an organization's media, among those that are online, speak this
 * protocol and can run `step`: instance workers, the org's own key workers, and the PostPin
 * Desktops its members offer for it (if the org allows them).
 * `own` leaves out the instance workers.
 */
export function eligibleWorkersWhere(a: {
	organizationId: string;
	step?: string;
	allowDesktop: boolean;
	own?: boolean;
	now?: Date;
}): Prisma.ProcessingWorkerWhereInput {
	const now = a.now ?? new Date();
	const scopes: Prisma.ProcessingWorkerWhereInput[] = [
		{ key: { organizationId: a.organizationId } },
	];
	if (!a.own) scopes.push({ key: { organizationId: null } });
	if (a.allowDesktop) {
		scopes.push({
			userId: { not: null },
			organizationIds: { has: a.organizationId },
			// still a member who may upload; the claim checks the export itself
			user: {
				memberships: {
					some: { organizationId: a.organizationId, role: { in: ["OWNER", "ADMIN", "MEMBER"] } },
				},
			},
		});
	}
	return {
		lastSeenAt: { gte: new Date(now.getTime() - ONLINE_WINDOW_MS) },
		stopped: false,
		protocol: WORKER_PROTOCOL,
		paused: false,
		...(a.step && { steps: { has: a.step } }),
		OR: scopes,
	};
}

// ─── the runner API's messages ──────────────────────────────────────────────
//
// What a worker sends takes fields this server doesn't know (the `newer` index signatures): a
// worker updated before its server adds optional fields, and the API's strict body check would
// turn them down otherwise.

export interface WorkerHello {
	/** chosen by the worker once and kept, e.g. a UUID in its config folder */
	workerId: string;
	/** e.g. the host name */
	name: string;
	/** the worker's release, e.g. 0.12.0 */
	version: string;
	protocol: number;
	/** e.g. darwin-arm64, docker-linux-x64 */
	platform: string;
	steps: string[];
	/** H.264 encoders that work on this machine, best first */
	encoders: string[];
	concurrency: number;
	/** PostPin Desktop: the organizations the user offers this machine for */
	organizationIds?: string[];
	/** what the machine is and why it encodes the way it does, for the lists of workers */
	diagnostics?: WorkerDiagnostics;
	/** a newer worker's fields this server doesn't know yet: accepted and ignored */
	[newer: string]: unknown;
}

/** A hardware encoder the worker tried when it started */
export interface EncoderAttempt {
	/** e.g. h264_nvenc */
	encoder: string;
	/** VAAPI: the render node, e.g. /dev/dri/renderD128 */
	device?: string;
	works: boolean;
	/** ffmpeg's last line when it failed */
	error?: string;
	/** a newer worker's fields this server doesn't know yet: accepted and ignored */
	[newer: string]: unknown;
}

export interface WorkerDiagnostics {
	/** the Docker image, the postpin-worker program or PostPin Desktop */
	runtime: "docker" | "program" | "desktop";
	/** e.g. Debian GNU/Linux 13 (trixie), macOS 15.4 */
	os: string;
	/** e.g. x64, arm64 */
	arch: string;
	cpu: string;
	cores: number;
	/** total memory in bytes */
	memory: number;
	/** ffmpeg's version, e.g. 9.1 */
	ffmpeg: string;
	/** the graphics hardware it sees, e.g. "NVIDIA driver 580.95", "/dev/dri/renderD128" */
	gpus: string[];
	/** every hardware encoder it tried, in order; none: the platform has none to try */
	hardware: EncoderAttempt[];
	/** a newer worker's fields this server doesn't know yet: accepted and ignored */
	[newer: string]: unknown;
}

export interface WorkerHelloResponse {
	/** the server's release; a headless worker updates itself to it */
	serverVersion: string;
	protocol: number;
	/** false: the worker speaks another protocol and gets no work until it is updated */
	compatible: boolean;
	pollIntervalMs: number;
	/** what this worker works for, to show */
	scope: { kind: "instance" } | { kind: "organization"; name: string } | { kind: "desktop" };
	/** PostPin Desktop: those of the organizations it offered that take it */
	organizationIds?: string[];
}

/** An organization a PostPin Desktop may be offered for (GET /api/v1/worker/organizations) */
export interface DesktopWorkerOrganization {
	id: string;
	name: string;
	/** false: its admins don't let members' PostPin Desktops process its media */
	allowed: boolean;
}

export interface WorkerPoll {
	/** how many more media it can take now; 0 to only renew its leases */
	capacity: number;
	/** the tasks it works on, their leases are renewed */
	taskIds: string[];
	/** progress of the steps it runs, 0 to 1 */
	progress?: WorkerProgress[];
	/** PostPin Desktop on battery: keeps its tasks, takes no new ones */
	paused?: boolean;
	/** tasks it gives back, e.g. while shutting down; their steps run on the server */
	release?: string[];
	/** its last poll before it stops: it counts as offline right away, not only after a minute */
	stopping?: boolean;
	/** a newer worker's fields this server doesn't know yet: accepted and ignored */
	[newer: string]: unknown;
}

export interface WorkerProgress {
	stepId: string;
	/** 0 to 1 */
	fraction: number;
	/** a newer worker's fields this server doesn't know yet: accepted and ignored */
	[newer: string]: unknown;
}

export interface WorkerStep {
	id: string;
	name: RemoteStepName;
	/** see the worker's executor/, a file per step */
	input: unknown;
	/** the bucket keys it may store */
	outputs: string[];
}

export interface WorkerTask {
	id: string;
	mediaId: string;
	/** steps waiting to run; a step is only listed until the worker starts it */
	steps: WorkerStep[];
}

export interface WorkerPollResponse {
	/** its tasks, newly claimed ones included */
	tasks: WorkerTask[];
	/** tasks it no longer holds (the lease ran out, the media is gone): stop working on them */
	lost: string[];
	compatible: boolean;
}

export interface WorkerSourceRequest {
	/** what the step reads, as in its input */
	source: { kind: "original" } | { kind: "proxy"; proxyId: string };
	/** a newer worker's fields this server doesn't know yet: accepted and ignored */
	[newer: string]: unknown;
}

export interface WorkerUploadRequest {
	key: string;
	contentType: string;
	/** a newer worker's fields this server doesn't know yet: accepted and ignored */
	[newer: string]: unknown;
}

export interface WorkerMultipartStart {
	key: string;
	contentType: string;
	/** a newer worker's fields this server doesn't know yet: accepted and ignored */
	[newer: string]: unknown;
}

export interface WorkerMultipartParts {
	key: string;
	uploadId: string;
	partNumbers: number[];
	/** a newer worker's fields this server doesn't know yet: accepted and ignored */
	[newer: string]: unknown;
}

export interface WorkerMultipartComplete {
	key: string;
	uploadId: string;
	parts: WorkerPart[];
	/** a newer worker's fields this server doesn't know yet: accepted and ignored */
	[newer: string]: unknown;
}

export interface WorkerMultipartAbort {
	key: string;
	uploadId: string;
	/** a newer worker's fields this server doesn't know yet: accepted and ignored */
	[newer: string]: unknown;
}

export interface WorkerPart {
	partNumber: number;
	etag: string;
	/** a newer worker's fields this server doesn't know yet: accepted and ignored */
	[newer: string]: unknown;
}

export interface WorkerStepResult {
	result: unknown;
	/** a newer worker's fields this server doesn't know yet: accepted and ignored */
	[newer: string]: unknown;
}

export interface WorkerStepFailure {
	error: string;
	/** a newer worker's fields this server doesn't know yet: accepted and ignored */
	[newer: string]: unknown;
}
