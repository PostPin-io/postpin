import { ffmpeg } from "../lib/ffmpeg.ts";
import { blurhashFilter, blurhashOf, blurhashOutput, readAll } from "../lib/blurhash.ts";
import type { SourceRef, StepContext } from "./context.ts";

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
