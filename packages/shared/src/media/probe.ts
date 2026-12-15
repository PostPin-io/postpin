import type { ProbedTiming } from "../logic/web-upload.ts";
import type { Rendition } from "./hls.ts";

/** ffprobe arguments for probe(): streams and format as JSON */
export function ffprobeArgs(input: string): string[] {
	return ["-v", "error", "-show_streams", "-show_format", "-of", "json", input];
}

export interface ProbedMedia {
	width: number;
	height: number;
	/** degrees from the display matrix, null without */
	rotation: number | null;
	hasAudio: boolean;
	/** seconds, null when the container doesn't say */
	duration: number | null;
	/** frame rate, start timecode and length, for a file without an editing program's timeline */
	timing: ProbedTiming;
}

interface TaggedStream {
	codec_type?: string;
	tags?: Record<string, string | undefined>;
}

/** The start timecode from the video's, another stream's or the container's tags ("tmcd" in MOV) */
export function probedTimecode(probe: {
	streams: TaggedStream[];
	format: { tags?: Record<string, string | undefined> };
}): string | null {
	const video = probe.streams.find((s) => s.codec_type === "video");
	const candidates = [video?.tags, ...probe.streams.map((s) => s.tags), probe.format.tags];
	for (const tags of candidates) {
		const timecode = tags?.["timecode"];
		if (timecode && /^\d{2}:\d{2}:\d{2}[:;.]\d{2}$/.test(timecode))
			return timecode.replace(".", ":");
	}
	return null;
}

/** "30000/1001" → 29.97; null for 0/0 and the like */
function rate(fraction: string | undefined): number | null {
	if (!fraction) return null;
	const [num, den = "1"] = fraction.split("/");
	const value = Number(num) / Number(den);
	return Number.isFinite(value) && value > 0 ? value : null;
}

/** Reads ffprobe's JSON; throws without a video stream */
export function parseProbe(json: string): ProbedMedia {
	const { streams = [], format = {} } = JSON.parse(json) as {
		streams?: (TaggedStream & {
			width?: number;
			height?: number;
			side_data_list?: { rotation?: number }[];
			avg_frame_rate?: string;
			r_frame_rate?: string;
			nb_frames?: string;
			duration?: string;
		})[];
		format?: { duration?: string; tags?: Record<string, string | undefined> };
	};
	const video = streams.find((s) => s.codec_type === "video");
	if (!video?.width || !video.height) throw new Error("The file has no video stream");
	const positive = (value: string | undefined) => {
		const n = Number(value);
		return Number.isFinite(n) && n > 0 ? n : null;
	};
	const duration = positive(format.duration);
	const frames = positive(video.nb_frames);
	return {
		width: video.width,
		height: video.height,
		rotation: video.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? null,
		hasAudio: streams.some((s) => s.codec_type === "audio"),
		duration,
		timing: {
			fps: rate(video.avg_frame_rate) ?? rate(video.r_frame_rate),
			timecode: probedTimecode({ streams, format }),
			frameCount: frames !== null ? Math.round(frames) : null,
			durationSeconds: positive(video.duration) ?? duration,
		},
	};
}

/** Global args so ffmpeg writes machine-readable progress to stdout and keeps stderr for errors */
export const PROGRESS_ARGS = ["-progress", "pipe:1", "-nostats", "-v", "error"];

/**
 * Reads the progress blocks ffmpeg writes with PROGRESS_ARGS ("out_time_us=…" lines). Feed it every
 * stdout chunk; it calls `onFraction` with 0..1 and keeps incomplete lines for the next chunk.
 */
export function progressReader(duration: number | null, onFraction: (fraction: number) => void) {
	let pending = "";
	return (chunk: string) => {
		pending += chunk;
		const lines = pending.split("\n");
		pending = lines.pop() ?? "";
		for (const line of lines) {
			if (!duration) continue;
			const match = /^out_time_us=(\d+)/.exec(line);
			if (match) onFraction(Math.min(Number(match[1]) / 1e6 / duration, 1));
			// the last out_time stops short of the duration by the last frame's length
			else if (line.trim() === "progress=end") onFraction(1);
		}
	};
}
