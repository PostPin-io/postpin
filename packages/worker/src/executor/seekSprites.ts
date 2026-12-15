import { ffmpeg } from "../lib/ffmpeg.ts";
import { splitJPEGs } from "../lib/image.ts";
import type { SourceRef, StepContext } from "./context.ts";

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
