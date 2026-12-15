import { ffmpeg } from "../lib/ffmpeg.ts";
import type { SourceRef, StepContext } from "./context.ts";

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
