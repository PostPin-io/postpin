// The media steps without the database or the bucket: what goes in is plain data, what comes out
// is files (through StepContext.put) and plain data. The server's worker runs them for its jobs
// (lib/delegation.ts), remote workers (PostPin Desktop, the headless worker) run them for the
// steps the server hands them over the runner API. Nothing here may import the database or env.
import type { Readable } from "node:stream";
import type { H264Encoder, Rendition } from "@postpin-io/shared/media/hls";
import { sceneDetectArgs } from "@postpin-io/shared/media/scene-detect";
import type { HlsInfo } from "@postpin-io/shared/types/HlsIndex";
import { ffmpeg, ffprobe, type ProbeResult } from "../lib/ffmpeg.ts";
import { encodeHls } from "../lib/hls.ts";
import { splitJPEGs } from "../lib/image.ts";
import { blurhashFilter, blurhashOf, blurhashOutput, readAll } from "../lib/blurhash.ts";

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

// ─── transcode ──────────────────────────────────────────────────────────────

export interface TranscodeInput {
	source: SourceRef;
	/** already picked for the original's size; `key` is where its proxy goes */
	renditions: (Rendition & { key: string; proxyId: string })[];
	hasAudio: boolean;
	audioBitRate: number;
}

export interface TranscodeOutput {
	/** same order as the renditions */
	proxies: { hls: HlsInfo; bytes: number; codecs: string; hasAudio: boolean }[];
}

/** Encodes all renditions in one ffmpeg run, which decodes the original only once */
export async function runTranscode(
	input: TranscodeInput,
	ctx: StepContext,
): Promise<TranscodeOutput> {
	// ffmpeg reports progress several times a second; passing it on once a second is plenty
	let lastProgress = 0;
	const results = await encodeHls(
		{
			input: await ctx.source(input.source),
			renditions: input.renditions,
			hasAudio: input.hasAudio,
			audioBitRate: input.audioBitRate,
			encoder: ctx.encoder,
		},
		(index, body) => ctx.put(input.renditions[index]!.key, body, "video/mp4"),
		(fraction) => {
			const now = Date.now();
			if (now - lastProgress < 1000) return;
			lastProgress = now;
			ctx.progress(fraction);
		},
	);
	return {
		proxies: results.map(({ hls, bytes, codecs, hasAudio }) => ({ hls, bytes, codecs, hasAudio })),
	};
}

// ─── probe ──────────────────────────────────────────────────────────────────

export interface ProbeInput {
	source: SourceRef;
}

export async function runProbe(input: ProbeInput, ctx: StepContext): Promise<ProbeResult> {
	return ffprobe(await ctx.source(input.source));
}

// ─── thumbnail ──────────────────────────────────────────────────────────────

export interface ThumbnailInput {
	source: SourceRef;
	key: string;
	frame: number;
	size: { width: number } | { height: number } | { width: number; height: number };
}

export interface ThumbnailOutput {
	blurhash: string | null;
}

function scaleFilter(size: ThumbnailInput["size"]) {
	// -2 keeps the aspect ratio while rounding to an even number of pixels
	const width = "width" in size ? size.width : -2;
	const height = "height" in size ? size.height : -2;
	return `scale=${width}:${height}`;
}

export async function runThumbnail(
	input: ThumbnailInput,
	ctx: StepContext,
): Promise<ThumbnailOutput> {
	// One decode for both: the frame is split, a tiny raw copy for the blurhash goes to fd 3
	const run = ffmpeg(
		[
			"-nostdin",
			"-i",
			await ctx.source(input.source),
			"-filter_complex",
			`[0:v]select=eq(n\\,${input.frame}),split=2[a][b];` +
				`[a]${scaleFilter(input.size)}[full];` +
				`[b]${blurhashFilter}[tiny]`,
			"-map",
			"[full]",
			"-frames:v",
			"1",
			"-f",
			"image2pipe",
			"-c:v",
			"png",
			"pipe:1",
			"-map",
			"[tiny]",
			...blurhashOutput("pipe:3"),
		],
		undefined,
		1,
	);
	// both at once: ffmpeg blocks as soon as either pipe is full
	const [, rgba] = await Promise.all([
		ctx.put(input.key, run.stdout, "image/png"),
		readAll(run.outputs[0]!),
		run.done,
	]);
	return { blurhash: blurhashOf(rgba) };
}

// ─── seek sprites ───────────────────────────────────────────────────────────

export interface SeekSpritesInput {
	/** the smallest proxy: it has exactly one keyframe per 2s segment */
	source: SourceRef;
	tile: { width: number; height: number };
	columns: number;
	rows: number;
	/** one per sheet the proxy's segments fill */
	keys: string[];
}

export interface SeekSpritesOutput {
	sheets: number;
}

/** One tile per keyframe of the proxy, `columns * rows` tiles per JPEG sheet */
export async function runSeekSprites(
	input: SeekSpritesInput,
	ctx: StepContext,
): Promise<SeekSpritesOutput> {
	const { tile, columns, rows } = input;
	const proc = ffmpeg([
		"-nostdin",
		// keyframes only: the proxy has exactly one per 2s segment, so this decodes about 1 frame in 50
		"-skip_frame",
		"nokey",
		"-i",
		await ctx.source(input.source),
		"-vf",
		`scale=${tile.width}:${tile.height}:force_original_aspect_ratio=decrease,` +
			`pad=${tile.width}:${tile.height}:(ow-iw)/2:(oh-ih)/2,tile=${columns}x${rows}`,
		"-fps_mode",
		"passthrough",
		"-c:v",
		"mjpeg",
		"-q:v",
		"5",
		"-f",
		"image2pipe",
		"pipe:1",
	]);
	// ffmpeg can fail while sheets are still uploading; catch it now so it isn't an unhandled rejection
	const ffmpegResult = proc.done.then(
		() => null,
		(error: unknown) => error,
	);

	let sheets = 0;
	// one sheet covers 200s, so even a feature has only a few dozen; uploading them in turn keeps it simple
	for await (const sheet of splitJPEGs(proc.stdout)) {
		const key = input.keys[sheets];
		if (key === undefined) {
			throw new Error(`Expected ${input.keys.length} sheets, ffmpeg wrote more`);
		}
		await ctx.put(key, sheet, "image/jpeg");
		sheets++;
	}
	const error = await ffmpegResult;
	if (error) throw error;
	if (sheets !== input.keys.length) {
		throw new Error(`Expected ${input.keys.length} sheets, ffmpeg wrote ${sheets}`);
	}
	return { sheets };
}

// ─── movie barcode ──────────────────────────────────────────────────────────

export interface MovieBarcodeInput {
	/** the smallest proxy, one keyframe per segment */
	source: SourceRef;
	/** the proxy's segments, one color each */
	count: number;
}

export interface MovieBarcodeOutput {
	/** rgb24, 3 bytes per keyframe, base64 */
	colors: string;
}

export async function runMovieBarcode(
	input: MovieBarcodeInput,
	ctx: StepContext,
): Promise<MovieBarcodeOutput> {
	const proc = ffmpeg([
		"-nostdin",
		// keyframes only: the proxy has exactly one per 2s segment, so this decodes about 1 frame in 50
		"-skip_frame",
		"nokey",
		"-i",
		await ctx.source(input.source),
		"-vf",
		`scale=1:1:flags=area`,
		"-fps_mode",
		"passthrough",
		"-pix_fmt",
		"rgb24",
		"-f",
		"rawvideo",
		"pipe:1",
	]);
	const ffmpegResult = proc.done.then(
		() => null,
		(error: unknown) => error,
	);
	const chunks: Buffer[] = [];
	for await (const chunk of proc.stdout) chunks.push(chunk as Buffer);
	const error = await ffmpegResult;
	if (error) throw error;

	// rgb24 at 1x1: 3 bytes per keyframe, one keyframe per segment
	const rgb = Buffer.concat(chunks);
	if (rgb.length !== input.count * 3) {
		throw new Error(`Expected ${input.count} barcode colors, ffmpeg wrote ${rgb.length / 3}`);
	}
	return { colors: rgb.toString("base64") };
}

// ─── scene detection ────────────────────────────────────────────────────────

export interface SceneDetectInput {
	source: SourceRef;
}

export interface SceneDetectOutput {
	/** what ffmpeg's metadata=print wrote, for parseSceneScores() */
	output: string;
}

export async function runSceneDetect(
	input: SceneDetectInput,
	ctx: StepContext,
): Promise<SceneDetectOutput> {
	const run = ffmpeg(sceneDetectArgs(await ctx.source(input.source)), (fraction) =>
		ctx.progress(fraction),
	);
	const chunks: Buffer[] = [];
	run.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
	await run.done;
	return { output: Buffer.concat(chunks).toString() };
}

// ─── shot thumbnails ────────────────────────────────────────────────────────

export interface ShotThumbnailsInput {
	source: SourceRef;
	shots: {
		index: number;
		/** where its thumbnail frame is in the original */
		seconds: number;
		small: string;
		large: string;
	}[];
	small: { width: number; height: number };
	large: { width: number; height: number };
	/** the raw copy for the blurhash, in the box of the others */
	tiny: { width: number; height: number };
}

export interface ShotThumbnailsOutput {
	/** by shot index */
	blurhashes: (string | null)[];
}

// each ffmpeg only range-requests around its seek point, so a few in parallel stay cheap
const SHOT_CONCURRENCY = 4;

const letterbox = (width: number, height: number) =>
	`scale=${width}:${height}:force_original_aspect_ratio=decrease,` +
	`pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2`;

const jpegOutput = (pipe: string) => [
	"-frames:v",
	"1",
	"-c:v",
	"mjpeg",
	"-q:v",
	"4",
	"-f",
	"image2pipe",
	pipe,
];

export interface ShotThumbnailsHooks {
	/** after each shot, with how many are done; returns false to stop (a newer render took over) */
	onShotDone?(index: number, blurhashes: (string | null)[], done: number): Promise<boolean>;
}

/** Two JPEGs per shot, a small and a large one, letterboxed into their boxes */
export async function runShotThumbnails(
	input: ShotThumbnailsInput,
	ctx: StepContext,
	hooks: ShotThumbnailsHooks = {},
): Promise<ShotThumbnailsOutput & { stopped: boolean }> {
	const { small, large, tiny, shots } = input;
	const source = await ctx.source(input.source);
	const count = Math.max(0, ...shots.map((shot) => shot.index + 1));
	const blurhashes: (string | null)[] = Array.from({ length: count }, () => null);

	async function render(shot: ShotThumbnailsInput["shots"][number]) {
		// One seek and decode for all sizes: the frame is split, the large one goes to fd 3, a
		// tiny raw copy in the same box for the blurhash to fd 4
		const run = ffmpeg(
			[
				"-nostdin",
				// -ss before -i seeks to the keyframe before, then decodes up to the exact frame
				"-ss",
				`${shot.seconds}`,
				"-i",
				source,
				"-filter_complex",
				`[0:v]split=3[a][b][c];[a]${letterbox(small.width, small.height)}[small];` +
					`[b]${letterbox(large.width, large.height)}[large];` +
					`[c]${letterbox(tiny.width, tiny.height)},format=rgba[tiny]`,
				"-map",
				"[small]",
				...jpegOutput("pipe:1"),
				"-map",
				"[large]",
				...jpegOutput("pipe:3"),
				"-map",
				"[tiny]",
				...blurhashOutput("pipe:4"),
			],
			undefined,
			2,
		);
		// all at once: ffmpeg blocks as soon as any pipe is full
		const [, , rgba] = await Promise.all([
			ctx.put(shot.small, run.stdout, "image/jpeg"),
			ctx.put(shot.large, run.outputs[0]!, "image/jpeg"),
			readAll(run.outputs[1]!),
			run.done,
		]);
		blurhashes[shot.index] = blurhashOf(rgba);
	}

	let next = 0;
	let done = 0;
	let stopped = false;
	await Promise.all(
		Array.from({ length: Math.min(SHOT_CONCURRENCY, shots.length) }, async () => {
			while (next < shots.length && !stopped) {
				const shot = shots[next++]!;
				await render(shot);
				done++;
				ctx.progress(done / shots.length);
				if (hooks.onShotDone && !(await hooks.onShotDone(shot.index, blurhashes, done))) {
					stopped = true;
				}
			}
		}),
	);
	return { blurhashes, stopped };
}

// ─── the registry ───────────────────────────────────────────────────────────

/** Every step a remote worker can run, by name; the names are the BullMQ job names */
export const STEPS = {
	transcode: runTranscode,
	probe: runProbe,
	thumbnail: runThumbnail,
	seekSprites: runSeekSprites,
	movieBarcode: runMovieBarcode,
	sceneDetect: runSceneDetect,
	shotThumbnails: runShotThumbnails,
} as const;

export type StepName = keyof typeof STEPS;
export const STEP_NAMES = Object.keys(STEPS) as StepName[];

export type StepInput<N extends StepName> = Parameters<(typeof STEPS)[N]>[0];
export type StepOutput<N extends StepName> = Awaited<ReturnType<(typeof STEPS)[N]>>;

/** Runs a step by name, for remote workers that get it over the wire */
export function runStep<N extends StepName>(
	name: N,
	input: StepInput<N>,
	ctx: StepContext,
): Promise<StepOutput<N>> {
	const step = STEPS[name] as (input: StepInput<N>, ctx: StepContext) => Promise<StepOutput<N>>;
	return step(input, ctx);
}
