import {
	formatSubtitleFile,
	type SubtitleCue,
	type SubtitleFileFormat,
} from "@postpin-io/shared/logic/subtitles";
import type { FrameRate } from "@postpin-io/shared/types/TimelineSnapshot";
import type { ExportableMarker } from "./rows.ts";

/** How long a point marker stays on screen as a subtitle */
const POINT_MARKER_SECONDS = 1;

export type SubtitleMarker = Pick<
	ExportableMarker,
	"frame" | "duration" | "name" | "description"
> & {
	category: { name: string } | null;
};

/**
 * "[Category] Title" over the description; a marker with only its category still says which. A title that the subtitle import shortened (it ends
 * with "…" and the description holds the whole text) is left out, so the text isn't there twice.
 */
export function subtitleText(marker: SubtitleMarker): string {
	const description = marker.description?.trim() ?? "";
	let title = marker.name?.trim() ?? "";
	if (
		title.endsWith("…") &&
		description.replace(/\s+/g, " ").startsWith(title.slice(0, -1).trimEnd())
	) {
		title = "";
	}
	const heading = [marker.category ? `[${marker.category.name}]` : "", title]
		.filter(Boolean)
		.join(" ");
	return [heading, description].filter(Boolean).join("\n");
}

/**
 * The markers as cues in seconds from the start of the video (00:00:00, whatever timecode the
 * timeline starts at), sorted by time. Point markers last a second, ranges to their out; nothing
 * runs past the end of the video. Markers outside the video or without any text are left out.
 * Overlapping markers stay overlapping.
 */
export function markersToCues(
	markers: SubtitleMarker[],
	timing: { frameRate: FrameRate; startFrame: number; /** 0 when unknown */ frameCount: number },
): SubtitleCue[] {
	const { fpsNumerator, fpsDenominator } = timing.frameRate;
	// From the frame's start, in real time: drop-frame timecodes aren't seconds
	const seconds = (frames: number) => (frames * fpsDenominator) / fpsNumerator;
	const videoEnd = timing.frameCount > 0 ? seconds(timing.frameCount) : Infinity;
	return [...markers]
		.sort((a, b) => a.frame - b.frame || a.duration - b.duration)
		.flatMap((marker) => {
			const frame = marker.frame - timing.startFrame;
			const text = subtitleText(marker);
			const start = seconds(frame);
			if (!text || frame < 0 || start >= videoEnd) return [];
			const end =
				marker.duration > 0 ? seconds(frame + marker.duration) : start + POINT_MARKER_SECONDS;
			return [{ start, end: Math.min(end, videoEnd), text }];
		});
}

export function buildSubtitles(cues: SubtitleCue[], format: SubtitleFileFormat): Blob {
	return new Blob([formatSubtitleFile(cues, format)], {
		type: format === "srt" ? "application/x-subrip;charset=utf-8" : "text/vtt;charset=utf-8",
	});
}
