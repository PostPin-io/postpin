import DeltaE from "delta-e";
import { hexToLab } from "@postpin-io/shared/logic/colors";
import { RESOLVE_MARKER_COLORS } from "@postpin-io/shared/logic/marker-categories";
import { formatTimecode, isTimecodeFrame } from "@postpin-io/shared/logic/timecode";
import type { FrameRate } from "@postpin-io/shared/types/TimelineSnapshot";
import type { SubtitleMarker } from "./subtitles.ts";

// Resolve's "timeline markers" EDL: each marker an event of its own with a
// `|C:ResolveColorBlue |M:Name |D:25` comment under it. Resolve reads it into the open timeline
// (File → Import → Timeline Markers from EDL), and so does PostPin's own EDL import (shared's edl.ts).

export type EdlMarker = SubtitleMarker & { category: { name: string; color: string } | null };

type ResolveColor = keyof typeof RESOLVE_MARKER_COLORS;
const RESOLVE_LABS = Object.entries(RESOLVE_MARKER_COLORS).map(
	([name, hex]) => [name as ResolveColor, hexToLab(hex)] as const,
);

/** The Resolve marker color closest to a category's, by eye (CIEDE2000, like the Resolve plugin) */
export function closestResolveColor(hex: string): ResolveColor {
	const lab = hexToLab(hex);
	let best: ResolveColor = "Blue";
	let bestDistance = Infinity;
	for (const [name, color] of RESOLVE_LABS) {
		const distance = DeltaE.getDeltaE00(lab, color);
		if (distance < bestDistance) [best, bestDistance] = [name, distance];
	}
	return best;
}

/**
 * The marker's name in Resolve: "[Category] Title – description" on one line. A Resolve marker EDL
 * carries no notes, and its colors are few, so the category travels in the name. `|` would end the
 * field and line breaks the event.
 */
export function edlMarkerName(marker: SubtitleMarker): string {
	const line = (text: string | null) =>
		(text ?? "").replace(/\|/g, "/").replace(/\s+/g, " ").trim();
	const description = line(marker.description);
	let title = line(marker.name);
	// a title the subtitle import shortened ("…") is the start of the description
	if (title.endsWith("…") && description.startsWith(title.slice(0, -1).trimEnd())) title = "";
	const heading = [marker.category ? `[${line(marker.category.name)}]` : "", title]
		.filter(Boolean)
		.join(" ");
	return [heading, description].filter(Boolean).join(" – ") || "Marker";
}

/** The markers that fit in an EDL, by time: those with a timecode, in and out (under 24 hours) */
export function edlMarkers<T extends EdlMarker>(markers: T[], frameRate: FrameRate): T[] {
	return [...markers]
		.filter(
			(m) =>
				isTimecodeFrame(m.frame, frameRate) &&
				isTimecodeFrame(m.frame + Math.max(m.duration, 1), frameRate),
		)
		.sort((a, b) => a.frame - b.frame || a.duration - b.duration);
}

/** The EDL text; markers that don't fit (see edlMarkers) are left out */
export function formatMarkerEdl(title: string, markers: EdlMarker[], frameRate: FrameRate): string {
	const tc = (frame: number) => formatTimecode(frame, frameRate);
	const lines = [
		`TITLE: ${title.replace(/\s+/g, " ").trim() || "Markers"}`,
		`FCM: ${frameRate.dropFrame ? "DROP FRAME" : "NON-DROP FRAME"}`,
		"",
	];
	edlMarkers(markers, frameRate).forEach((marker, i) => {
		// Resolve gives point markers a length of 1, and the event spans the marker
		const length = Math.max(marker.duration, 1);
		const color = marker.category ? closestResolveColor(marker.category.color) : "Blue";
		const record = `${tc(marker.frame)} ${tc(marker.frame + length)}`;
		lines.push(
			`${String(i + 1).padStart(3, "0")}  001      V     C        ${record} ${record}  `,
			` |C:ResolveColor${color} |M:${edlMarkerName(marker)} |D:${length}`,
			"",
		);
	});
	// CMX3600 comes from DOS: CRLF reads everywhere
	return lines.join("\r\n");
}

export function buildMarkerEdl(title: string, markers: EdlMarker[], frameRate: FrameRate): Blob {
	return new Blob([formatMarkerEdl(title, markers, frameRate)], {
		type: "text/plain;charset=utf-8",
	});
}
