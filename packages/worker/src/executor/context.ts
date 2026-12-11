// What a step gets from whoever runs it: its sources, where its files go, progress and the encoder.
// The server's worker passes the bucket, remote workers presigned URLs (lib/delegation.ts,
// remote/runner.ts).
import type { Readable } from "node:stream";
import type { H264Encoder } from "@postpin-io/shared/media/hls";

/** A file a step reads: the media's original, or one of its proxies */
export type SourceRef = { kind: "original" } | { kind: "proxy"; proxyId: string };

export interface StepContext {
	/** What ffmpeg reads for `ref`: a (presigned) URL or a local path */
	source(ref: SourceRef): Promise<string>;
	/** Stores a file under `key`, which must be one of the step's output keys */
	put(key: string, body: Readable | Buffer, contentType: string): Promise<void>;
	/** 0 to 1 */
	progress(fraction: number): void;
	/** The H.264 encoder for the proxies */
	encoder: H264Encoder;
}
