import { formatTimecode, parseTimecode } from "@postpin-io/shared/logic/timecode";
import type { TimelineSnapshot } from "@postpin-io/shared/types/TimelineSnapshot";
import type { FrameRange, RenderRangeInfo } from "./bridge";

/** What the user chose in the Upload tab */
export interface RangeChoice {
	/** the program's In and Out points instead of the typed ones */
	useInOut: boolean;
	/** typed timecodes, empty for the timeline's start or end. Out is the last frame rendered. */
	inText: string;
	outText: string;
}

export type ResolvedRange =
	/** null renders the whole timeline */
	{ range: FrameRange | null; error?: undefined } | { range?: undefined; error: string };

function parseField(text: string, info: RenderRangeInfo, name: string) {
	try {
		return { frame: parseTimecode(text.trim(), info.frameRate) };
	} catch {
		return { error: `${name} isn't a timecode (HH:MM:SS:FF).` };
	}
}

/**
 * The part of the timeline to render, null for all of it. Empty fields stand for the timeline's
 * start and end; a range that is the whole timeline is null too, so nothing changes for hosts.
 */
export function resolveRange(choice: RangeChoice, info: RenderRangeInfo): ResolvedRange {
	let range: FrameRange;
	if (choice.useInOut) {
		if (!info.inOut) return { range: null };
		range = info.inOut;
	} else {
		const inText = choice.inText.trim();
		const outText = choice.outText.trim();
		if (!inText && !outText) return { range: null };
		let start = info.timeline.start;
		let end = info.timeline.end;
		if (inText) {
			const parsed = parseField(inText, info, "In");
			if (parsed.error !== undefined) return { error: parsed.error };
			start = parsed.frame;
		}
		if (outText) {
			const parsed = parseField(outText, info, "Out");
			if (parsed.error !== undefined) return { error: parsed.error };
			end = parsed.frame + 1;
		}
		// the programs reject a range past the timeline or pad it with black, and the export's
		// snapshot would say it's longer than the render
		const first = formatTimecode(info.timeline.start, info.frameRate);
		const last = formatTimecode(info.timeline.end - 1, info.frameRate);
		if (start < info.timeline.start)
			return { error: `In is before the timeline's start (${first}).` };
		if (start >= info.timeline.end) return { error: `In is after the timeline's end (${last}).` };
		if (end > info.timeline.end) return { error: `Out is after the timeline's end (${last}).` };
		if (end <= info.timeline.start)
			return { error: `Out is before the timeline's start (${first}).` };
		range = { start, end };
	}
	if (range.end <= range.start) return { error: "Out has to come after In." };
	if (range.start === info.timeline.start && range.end === info.timeline.end)
		return { range: null };
	return { range };
}

/** "01:00:10:00 – 01:02:00:00", with the last frame rendered as Out like in the programs */
export function formatRange(range: FrameRange, info: Pick<RenderRangeInfo, "frameRate">) {
	return `${formatTimecode(range.start, info.frameRate)} – ${formatTimecode(range.end - 1, info.frameRate)}`;
}

/**
 * The snapshot of an export that covers only `range`: it starts and ends there, clips outside are
 * left out and clips across its edges are cut, so the web app shows what the render has.
 */
export function trimSnapshot(snapshot: TimelineSnapshot, range: FrameRange): TimelineSnapshot {
	const timelineFps = snapshot.frameRate.fpsNumerator / snapshot.frameRate.fpsDenominator;
	const media = new Map(snapshot.mediaItems.map((item) => [item.id, item]));
	const tracks = snapshot.tracks.map((track) => ({
		...track,
		clips: track.clips.flatMap((clip) => {
			const start = Math.max(clip.startFrameIndex, range.start);
			const end = Math.min(clip.startFrameIndex + clip.durationFrameCount, range.end);
			if (end <= start) return [];
			const cut = start - clip.startFrameIndex;
			let sourceStartFrameIndex = clip.sourceStartFrameIndex;
			const item = clip.mediaId ? media.get(clip.mediaId) : undefined;
			if (cut > 0 && sourceStartFrameIndex !== null && item) {
				const mediaFps = item.frameRate.fpsNumerator / item.frameRate.fpsDenominator;
				sourceStartFrameIndex += Math.round((cut * clip.speed * mediaFps) / timelineFps);
			}
			return [
				{ ...clip, startFrameIndex: start, durationFrameCount: end - start, sourceStartFrameIndex },
			];
		}),
	}));
	const used = new Set(tracks.flatMap((track) => track.clips.map((clip) => clip.mediaId)));
	return {
		...snapshot,
		tracks,
		mediaItems: snapshot.mediaItems.filter((item) => used.has(item.id)),
		startFrameIndex: range.start,
		durationFrameCount: range.end - range.start,
	};
}
