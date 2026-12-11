import { ffmpeg } from "../lib/ffmpeg.ts";
import { blurhashOf, blurhashOutput, readAll } from "../lib/blurhash.ts";
import type { SourceRef, StepContext } from "./context.ts";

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
