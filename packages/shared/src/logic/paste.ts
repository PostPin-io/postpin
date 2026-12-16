import type { FrameRate } from "../types/TimelineSnapshot.ts";
import {
	isInTimeline,
	lastFrameOf,
	timelineBounds,
	type FrameRange,
	type TimelineRange,
} from "./ranges.ts";

// Where pasted markers land on the target export. The earliest one goes to the anchor (the
// playhead), the others keep their distance to it. When the two exports run at different frame
// rates or the markers don't all fit on the target's timeline, the user decides what happens:
// these are the choices, the server asks for them (pasteMarkers in markers.remote.ts).

/**
 * Different frame rates: "convert" keeps the distances and lengths in time (seconds), "keep"
 * keeps them in frames, so they get longer or shorter in time
 */
export type PasteFrameRateChoice = "convert" | "keep";

/**
 * Markers entirely off the target's timeline: "fit" puts them at its end (or start), keeping their
 * length as far as it goes, "skip" leaves them out
 */
export type PasteOutsideChoice = "fit" | "skip";

/** Ranges only partly on the target's timeline: "trim" cuts them off at its end, "skip" leaves them out */
export type PastePartialChoice = "trim" | "skip";

const fps = (rate: FrameRate) => rate.fpsNumerator / rate.fpsDenominator;

/** Whether frames of one rate are as long as frames of the other (drop frame aside) */
export const sameFrameRate = (a: FrameRate, b: FrameRate) =>
	a.fpsNumerator * b.fpsDenominator === b.fpsNumerator * a.fpsDenominator;

/** Target frames per source frame; 1 when the frames stay as they are */
export function frameScale(
	source: FrameRate | null | undefined,
	target: FrameRate | null | undefined,
	choice: PasteFrameRateChoice | undefined,
) {
	if (choice !== "convert" || !source || !target) return 1;
	const from = fps(source);
	const to = fps(target);
	return from > 0 && to > 0 ? to / from : 1;
}

/**
 * The ranges the markers get on the target, in the same order: the earliest at anchor, the others
 * at their distance from it, times scale. A range stays a range (at least one frame).
 */
export function placePasted(ranges: FrameRange[], anchor: number, scale = 1): FrameRange[] {
	if (ranges.length === 0) return [];
	const minFrame = Math.min(...ranges.map((r) => r.frame));
	return ranges.map((r) => ({
		frame: anchor + Math.round((r.frame - minFrame) * scale),
		duration: r.duration > 0 ? Math.max(1, Math.round(r.duration * scale)) : 0,
	}));
}

/**
 * Whether a range that isn't on the timeline as a whole still covers some of it: a range running
 * past the end (or starting before the start). Cut off there, the part on the timeline is left.
 */
export function isPartlyInTimeline(range: FrameRange, timeline: TimelineRange) {
	const { first, last } = timelineBounds(timeline);
	return !isInTimeline(range, timeline) && range.frame <= last && lastFrameOf(range) >= first;
}

/**
 * A range moved onto the timeline: one that starts after the end goes to the end (keeping its
 * length as far as the timeline is long), one that runs past it ends on the last frame. Likewise
 * at the start. A range on the timeline comes back unchanged.
 */
export function fitToTimeline(range: FrameRange, timeline: TimelineRange): FrameRange {
	if (isInTimeline(range, timeline)) return range;
	const { first, last } = timelineBounds(timeline);
	if (range.duration === 0) {
		return { frame: Math.min(Math.max(range.frame, first), last), duration: 0 };
	}
	const length = Math.min(range.duration, last - first + 1);
	if (range.frame > last) return { frame: last - length + 1, duration: length };
	if (range.frame < first) {
		const rangeEnd = range.frame + range.duration - 1;
		// Entirely before the start: at the start with its length; running into it: shortened
		const end = rangeEnd < first ? first + length - 1 : Math.min(rangeEnd, last);
		return { frame: first, duration: end - first + 1 };
	}
	return { frame: range.frame, duration: last - range.frame + 1 };
}
