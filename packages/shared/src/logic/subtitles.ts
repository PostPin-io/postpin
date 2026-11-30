// Subtitles (SRT, WebVTT), read in the browser: as a subtitle track shown over the video
// (parseSubtitleCues, placed by placeSubtitleCues), or as markers in the "Subtitles" category, at
// the start of every cue or from its in to its out (parseSubtitles, a cut list like an EDL's, see
// cut-list.ts). As markers they need the timeline's frame rate to become timecodes; a subtitle
// file has no clips and never replaces the timeline.
import { CUT_LIST_MAX_MARKERS, CutListError, type CutList } from "./cut-list.ts";
import { isReservedCategoryName } from "./marker-categories.ts";
import { formatTimecode, INVALID_TIMECODE } from "./timecode.ts";
import type { FrameRate } from "../types/TimelineSnapshot.ts";

const NAME_MAX = 500;
const NOTE_MAX = 5000;

/** "00:01:02,345", "00:01:02.345" (SRT) or "01:02.345" (WebVTT, hours optional) */
const TIME = /(?:(\d+):)?(\d{1,2}):(\d{2})[,.](\d{1,3})/;
const CUE_TIMES = new RegExp(`^\\s*${TIME.source}\\s*-->\\s*${TIME.source}`);

/** Whether a file is subtitles: by its name, or by its first cue when the name doesn't say */
export function isSubtitles(text: string, fileName?: string | null): boolean {
	if (fileName && /\.(srt|vtt)$/i.test(fileName)) return true;
	const start = text.replace(/^\uFEFF/, "").trimStart();
	if (start.startsWith("WEBVTT")) return true;
	// SRT: a cue number, then its times
	return /^\d+\s*\r?\n/.test(start) && CUE_TIMES.test(start.split(/\r?\n/)[1] ?? "");
}

const milliseconds = (m: RegExpMatchArray, i: number) =>
	((Number(m[i] ?? 0) * 60 + Number(m[i + 1])) * 60 + Number(m[i + 2])) * 1000 +
	Number(m[i + 3]!.padEnd(3, "0"));

/** Tags (<i>, <c.yellow>, <00:01.000>) and SSA overrides ({\an8}) go; entities are decoded */
const plainText = (line: string) =>
	line
		.replace(/<[^>]*>/g, "")
		.replace(/\{\\[^}]*\}/g, "")
		.replace(/&nbsp;/g, " ")
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&amp;/g, "&")
		.trim();

/** Longest category name a subtitle may bring (the cut list's marker label) */
const CATEGORY_MAX = 50;
/** "[Grading] Title": the category the marker export writes before the title */
const CATEGORY = new RegExp(`^\\[([^\\[\\]\\n]{1,${CATEGORY_MAX}})\\]\\s*`);

/**
 * A cue as a marker: "[Category] Title" on its first line, the description below, as the marker
 * export writes them. Without a category the whole text is the title, lines joined by spaces.
 * "[Done]" is no category ("#Done" closes markers in the NLE), its text stays.
 */
export function subtitleMarkerText(text: string): {
	category: string | null;
	name: string;
	description: string | null;
} {
	const match = text.match(CATEGORY);
	const category = match?.[1]!.trim();
	if (!match || !category || isReservedCategoryName(category)) {
		return { category: null, name: text.replace(/\n/g, " "), description: null };
	}
	const [title = "", ...rest] = text.slice(match[0].length).split("\n");
	return { category, name: title.trim(), description: rest.join("\n").trim() || null };
}

const cut = (text: string, max: number) =>
	text.length > max ? `${text.slice(0, max - 1)}…` : text;

/** A subtitle: from `start` to `end` in seconds, its lines joined by "\n" */
export type SubtitleCue = { start: number; end: number; text: string };

/** Most cues a file may have, as a track or as markers */
export const SUBTITLE_MAX_CUES = CUT_LIST_MAX_MARKERS;

/**
 * The cues of an SRT or WebVTT file, sorted by their start, times in seconds of the file. Cues
 * may come in any order; cues without text are left out. Throws a CutListError without any cue.
 */
export function parseSubtitleCues(text: string): SubtitleCue[] {
	const cues: SubtitleCue[] = [];
	// cues are blocks between blank lines; the header, NOTE, STYLE and REGION blocks have no times
	const blocks = text.replace(/^\uFEFF/, "").split(/\r?\n[ \t]*\r?\n/);
	for (const block of blocks) {
		const lines = block.split(/\r?\n/);
		const timesAt = lines.findIndex((l) => CUE_TIMES.test(l));
		if (timesAt < 0) continue;
		const times = lines[timesAt]!.match(CUE_TIMES)!;
		const textLines = lines
			.slice(timesAt + 1)
			.map(plainText)
			.filter(Boolean);
		if (textLines.length === 0) continue;
		const start = milliseconds(times, 1) / 1000;
		cues.push({
			start,
			end: Math.max(start, milliseconds(times, 5) / 1000),
			text: textLines.join("\n"),
		});
	}
	if (cues.length === 0) throw new CutListError("The file has no subtitles");
	if (cues.length > SUBTITLE_MAX_CUES) {
		throw new CutListError(`The file has more than ${SUBTITLE_MAX_CUES} subtitles`);
	}
	// stable: cues at the same time keep the file's order
	return cues.sort((a, b) => a.start - b.start);
}

/**
 * The cues of an SRT or WebVTT file as a cut list of markers at `frameRate`: point markers at
 * their start, or with `ranges` from their start to their end. Throws a CutListError when there
 * is no cue or a time doesn't fit a timecode.
 */
export function parseSubtitles(
	text: string,
	frameRate: FrameRate,
	title = "",
	{ ranges = false }: { ranges?: boolean } = {},
): CutList {
	// in whole numbers as long as possible: 2.3 s at 25 fps is 57.5 frames, not 57.4999…
	const frameAt = (seconds: number) =>
		Math.round(
			(Math.round(seconds * 1000) * frameRate.fpsNumerator) / (1000 * frameRate.fpsDenominator),
		);
	const markers = parseSubtitleCues(text).map((cue): CutList["markers"][number] => {
		const frame = frameAt(cue.start);
		const at = formatTimecode(frame, frameRate);
		const { category, name, description } = subtitleMarkerText(cue.text);
		if (at === INVALID_TIMECODE) {
			throw new CutListError(`Subtitle "${cut(cue.text.replace(/\n/g, " "), 40)}" starts too late`);
		}
		// where the name had to be shortened, the description starts with all of it
		const note =
			name.length > NAME_MAX ? [name, description].filter(Boolean).join("\n") : description;
		return {
			name: cut(name, NAME_MAX),
			note: note ? cut(note, NOTE_MAX) : null,
			at,
			// a range is at least a frame long, even for a cue shorter than half a frame
			duration: ranges ? Math.max(1, frameAt(cue.end) - frame) : 0,
			host: "Subtitles",
			// the category's name, or none: the Subtitles category (see markerCategory)
			label: category ?? "",
		};
	});
	return { format: "subtitles", title, frameRate, tracks: [], markers };
}

/**
 * Cues placed on a video of `duration` seconds, whose timeline starts at `timelineStart` seconds:
 * subtitles written in the timeline's timecodes (from 01:00:00, say) are moved back by whole hours
 * like imported markers (see cutListOffset). Cues past the end are left out, the last one ends
 * with the video. Throws a CutListError when no cue is inside the video.
 */
export function placeSubtitleCues(
	cues: SubtitleCue[],
	{ duration, timelineStart }: { duration: number; timelineStart: number },
): SubtitleCue[] {
	const first = cues[0]?.start ?? 0;
	const hour = 3600;
	const offset =
		first < duration
			? 0
			: first >= timelineStart && first - timelineStart < duration
				? timelineStart
				: Math.floor(first / hour) * hour;
	const placed = cues.flatMap((cue) => {
		const start = cue.start - offset;
		if (start < 0 || start >= duration) return [];
		return [{ ...cue, start, end: Math.min(cue.end - offset, duration) }];
	});
	if (placed.length === 0) throw new CutListError("No subtitle is inside the video");
	return placed;
}

/** The subtitle files PostPin writes */
export type SubtitleFileFormat = "srt" | "vtt";

/** "01:02:03,456" (SRT) or "01:02:03.456" (WebVTT) */
function cueTime(seconds: number, format: SubtitleFileFormat) {
	const ms = Math.max(0, Math.round(seconds * 1000));
	const pad = (value: number, length = 2) => String(value).padStart(length, "0");
	const time = `${pad(Math.floor(ms / 3_600_000))}:${pad(Math.floor(ms / 60_000) % 60)}:${pad(Math.floor(ms / 1000) % 60)}`;
	return `${time}${format === "srt" ? "," : "."}${pad(ms % 1000, 3)}`;
}

/** Lines that can't end the cue early or be read as its times, and in WebVTT no markup */
function cueText(text: string, format: SubtitleFileFormat) {
	return (
		text
			.split(/\r?\n|\r/)
			.map((line) => line.trim())
			// a blank line would end the cue
			.filter(Boolean)
			// "-->" would be read as the cue's times
			.map((line) => line.replaceAll("-->", "->"))
			// WebVTT reads "<" and "&" as markup; SRT has no escapes, players show it as typed
			.map((line) =>
				format === "vtt"
					? line.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
					: line,
			)
			.join(format === "srt" ? "\r\n" : "\n")
	);
}

/**
 * An SRT or WebVTT file of the cues, numbered in their order (cues should be sorted by start).
 * Cues without text are left out; a cue ends at least a millisecond after it starts.
 */
export function formatSubtitleFile(cues: SubtitleCue[], format: SubtitleFileFormat): string {
	const newline = format === "srt" ? "\r\n" : "\n";
	const blocks = cues
		.map((cue) => ({ ...cue, text: cueText(cue.text, format) }))
		.filter((cue) => cue.text)
		.map((cue, i) => {
			const end = Math.max(cue.end, cue.start + 0.001);
			return [
				String(i + 1),
				`${cueTime(cue.start, format)} --> ${cueTime(end, format)}`,
				cue.text,
			].join(newline);
		});
	const header = format === "vtt" ? [`WEBVTT`] : [];
	return [...header, ...blocks].map((block) => block + newline).join(newline);
}
