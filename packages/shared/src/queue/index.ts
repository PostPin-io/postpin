import {
	FlowProducer,
	Queue,
	type ConnectionOptions,
	type FlowJob,
	type FlowJobNode,
	type FlowOpts,
	type Job,
	type JobNode,
	type JobsOptions,
} from "bullmq";
import type { RedisEnv } from "../env/index.ts";
import type {
	CleanupMessage,
	DataMigrationsMessage,
	MovieBarcodeMessage,
	ProbeMessage,
	ReorientMessage,
	SceneDetectMessage,
	CutListMessage,
	SeekSpritesMessage,
	SetMediaProcessingDoneMessage,
	ShotThumbnailsMessage,
	ThumbnailMessage,
	TranscodeMessage,
	VerifyProxiesMessage,
} from "./messages.ts";
export type * from "./messages.ts";

export const JobWeights: {
	[N in keyof QueueJobs["media-heavy"] | keyof QueueJobs["media-light"]]: number;
} = {
	transcode: 100,
	verifyProxies: 10,
	thumbnail: 10,
	probe: 10,
	setMediaProcessingDone: 1,
	seekSprites: 50,
	shotThumbnails: 50,
	movieBarcode: 50,
	sceneDetect: 50,
	cutList: 10,
	reorient: 10,
};

// media jobs only: these feed the processing progress shown for a video
export const JobLabels: {
	[N in keyof QueueJobs["media-heavy"] | keyof QueueJobs["media-light"]]: string;
} = {
	transcode: "Transcode",
	verifyProxies: "Verify Review Versions",
	thumbnail: "Generate Thumbnail",
	probe: "Analyze Media",
	setMediaProcessingDone: "Done",
	seekSprites: "Seek Thumbnails",
	shotThumbnails: "Shot Thumbnails",
	movieBarcode: "Movie Barcode",
	sceneDetect: "Detecting cuts",
	cutList: "Reading the timeline data",
	reorient: "Checking the orientation",
};

/**
 * For media jobs: storage or the database briefly unreachable (a DNS hiccup, a restart) shouldn't
 * fail a video's processing. A flow's parent only fails once a child used up its attempts.
 * The waits (1, 2, 4 and 8 minutes) span about a quarter of an hour, because DNS outages on the
 * server lasted up to seven minutes and ffmpeg's own reconnects give up after about 30 seconds.
 */
export const mediaJobRetries = {
	attempts: 5,
	backoff: { type: "exponential", delay: 60_000 },
} as const satisfies JobsOptions;

export const Queues = {
	heavy: "media-heavy",
	light: "media-light",
	maintenance: "maintenance",
} as const;

export type QueueName = (typeof Queues)[keyof typeof Queues];

export interface QueueJobs {
	[Queues.heavy]: { transcode: TranscodeMessage };
	[Queues.light]: {
		thumbnail: ThumbnailMessage;
		probe: ProbeMessage;
		setMediaProcessingDone: SetMediaProcessingDoneMessage;
		seekSprites: SeekSpritesMessage;
		verifyProxies: VerifyProxiesMessage;
		shotThumbnails: ShotThumbnailsMessage;
		movieBarcode: MovieBarcodeMessage;
		sceneDetect: SceneDetectMessage;
		cutList: CutListMessage;
		reorient: ReorientMessage;
	};
	[Queues.maintenance]: { cleanup: CleanupMessage; dataMigrations: DataMigrationsMessage };
}

export type JobName<Q extends QueueName> = keyof QueueJobs[Q] & string;
export type JobData<Q extends QueueName, N extends JobName<Q>> = QueueJobs[Q][N];

export type QueueJob<Q extends QueueName> = {
	[N in JobName<Q>]: Job<JobData<Q, N>, unknown, N>;
}[JobName<Q>];

export interface TypedQueue<Q extends QueueName> extends Omit<Queue, "add" | "addBulk"> {
	add<N extends JobName<Q>>(
		name: N,
		data: JobData<Q, N>,
		opts?: JobsOptions,
	): Promise<Job<JobData<Q, N>, unknown, N>>;
	addBulk(
		jobs: { [N in JobName<Q>]: { name: N; data: JobData<Q, N>; opts?: JobsOptions } }[JobName<Q>][],
	): Promise<QueueJob<Q>[]>;
}

export function queueOptions(env: RedisEnv): { connection: ConnectionOptions } {
	return {
		connection: {
			host: env.REDIS_HOST,
			port: env.REDIS_PORT,
			...(env.REDIS_USE_SSL && { tls: {} }),
		},
	};
}

export function getQueue<Q extends QueueName>(name: Q, env: RedisEnv): TypedQueue<Q> {
	return new Queue(name, queueOptions(env)) as unknown as TypedQueue<Q>;
}

type TypedFlowNode<Opts> = {
	[Q in QueueName]: {
		[N in JobName<Q>]: {
			name: N;
			queueName: Q;
			data: JobData<Q, N>;
			prefix?: string;
			opts?: Opts;
			children?: TypedFlowChildJob[];
		};
	}[JobName<Q>];
}[QueueName];

export type TypedFlowChildJob = TypedFlowNode<FlowJobNode["opts"]>;
export type TypedFlowJob = TypedFlowNode<FlowJob["opts"]>;

export interface TypedFlowProducer extends Omit<FlowProducer, "add" | "addBulk"> {
	add(flow: TypedFlowJob, opts?: FlowOpts): Promise<JobNode>;
	addBulk(flows: TypedFlowJob[]): Promise<JobNode[]>;
}

export function getFlowProducer(env: RedisEnv): TypedFlowProducer {
	return new FlowProducer(queueOptions(env)) as unknown as TypedFlowProducer;
}
