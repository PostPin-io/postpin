/**
 * A video put together from clips on a black frame, with one audio file: for hosts that can only
 * bounce audio (SoundCraft), the picture is built from the session's video clips. Needs the
 * `color`, `overlay` and `setpts` filters (tools/ffmpeg/configure-flags.sh).
 */
export interface CompositeClip {
	path: string;
	/** where the clip starts in its file, in seconds */
	in: number;
	/** where it starts in the output, in seconds */
	at: number;
	duration: number;
}

export interface CompositeOptions {
	width: number;
	height: number;
	/** "25", "30000/1001" */
	fps: string;
	/** the output's length in seconds */
	duration: number;
	/** bottom first: a later clip covers an earlier one where they overlap */
	clips: CompositeClip[];
	audio: string;
	output: string;
	/** "01:00:00:00", the output's start timecode */
	timecode?: string;
	/** e.g. progress arguments, before everything else */
	globalArgs?: string[];
}

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
const seconds = (n: number) => Math.max(0, n).toFixed(6);

export function compositeArgs(options: CompositeOptions): string[] {
	const width = even(options.width);
	const height = even(options.height);
	const clips = options.clips.filter((c) => c.duration > 0 && c.at < options.duration);
	const inputs = clips.flatMap((c) => [
		"-ss",
		seconds(c.in),
		"-t",
		seconds(Math.min(c.duration, options.duration - c.at)),
		"-i",
		c.path,
	]);
	// the black frame sets size, rate and length; each clip is fitted in and moved to its time
	const graph = [
		`color=c=black:s=${width}x${height}:r=${options.fps}:d=${seconds(options.duration)}[v0]`,
		...clips.flatMap((c, i) => [
			`[${i}:v:0]scale=${width}:${height}:force_original_aspect_ratio=decrease,` +
				`pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,` +
				`setpts=PTS-STARTPTS+${seconds(c.at)}/TB[c${i}]`,
			`[v${i}][c${i}]overlay=eof_action=pass:repeatlast=0[v${i + 1}]`,
		]),
		`[v${clips.length}]format=yuv420p[out]`,
	].join(";");
	return [
		...(options.globalArgs ?? []),
		"-y",
		...inputs,
		"-i",
		options.audio,
		"-filter_complex",
		graph,
		"-map",
		"[out]",
		"-map",
		`${clips.length}:a:0`,
		"-c:v",
		"libx264",
		"-preset",
		"veryfast",
		"-crf",
		"16",
		"-c:a",
		"aac",
		"-b:a",
		"320k",
		"-t",
		seconds(options.duration),
		...(options.timecode ? ["-timecode", options.timecode] : []),
		"-movflags",
		"+faststart",
		options.output,
	];
}
