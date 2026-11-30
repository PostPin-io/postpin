import type { FrameRate } from "../types/TimelineSnapshot.ts";

/** A marker's place on the timeline: duration 0 is a point marker */
export interface FrameRange {
	frame: number;
	duration: number;
}

export interface TimelineRange {
	startFrameIndex: number;
	durationFrameCount: number;
}

/** The last frame a marker covers. A point marker covers its own frame. */
export const lastFrameOf = ({ frame, duration }: FrameRange) => frame + Math.max(duration, 1) - 1;

/** First and last frame of a timeline. An empty timeline still has its start frame. */
export function timelineBounds({ startFrameIndex, durationFrameCount }: TimelineRange) {
	return {
		first: startFrameIndex,
		last: startFrameIndex + Math.max(durationFrameCount, 1) - 1,
	};
}

/** Whether the whole range sits on the timeline, from its start to its last frame */
export function isInTimeline(range: FrameRange, timeline: TimelineRange) {
	const { first, last } = timelineBounds(timeline);
	return range.frame >= first && lastFrameOf(range) <= last;
}

/**
 * The timeline with a length when it has none. A plugin that saw no clips (an EffectCraft comp of
 * only shapes and text) can send 0 frames, and the player can't lay out a timeline without frames:
 * the video's length fills in, else a single frame. Other timelines come back unchanged.
 */
export function withPlayableLength<T extends TimelineRange & { frameRate: FrameRate }>(
	timeline: T,
	videoSeconds: number | null | undefined,
): T {
	if (Number.isFinite(timeline.durationFrameCount) && timeline.durationFrameCount > 0) {
		return timeline;
	}
	const { fpsNumerator, fpsDenominator } = timeline.frameRate;
	const frames =
		videoSeconds && Number.isFinite(videoSeconds) && videoSeconds > 0 && fpsNumerator > 0
			? Math.round((videoSeconds * fpsNumerator) / fpsDenominator)
			: 0;
	return { ...timeline, durationFrameCount: Math.max(frames, 1) };
}
