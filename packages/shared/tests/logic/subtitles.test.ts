import { describe, expect, it } from "vitest";
import { CutListError, cutListMarkers } from "../../src/logic/cut-list.ts";
import {
	formatSubtitleFile,
	isSubtitles,
	parseSubtitleCues,
	subtitleMarkerText,
	parseSubtitles,
	placeSubtitleCues,
} from "../../src/logic/subtitles.ts";
import { placeCutListMarkers } from "../../src/logic/web-upload.ts";

const rate25 = { fpsNumerator: 25, fpsDenominator: 1, dropFrame: false };
const rate2997df = { fpsNumerator: 30000, fpsDenominator: 1001, dropFrame: true };

const srt = [
	"1",
	"00:00:00,000 --> 00:00:01,400",
	"wheelie weltrekord ",
	"",
	"2",
	"00:00:01,400 --> 00:00:02,300",
	"mit 60€",
	"klapprad",
	"",
	// out of order, as some tools write them
	"3",
	"00:00:00,500 --> 00:00:00,520",
	"<i>kurz</i>",
	"",
].join("\r\n");

describe("isSubtitles", () => {
	it("by the file name", () => {
		expect(isSubtitles("", "Film.SRT")).toBe(true);
		expect(isSubtitles("", "film.vtt")).toBe(true);
		expect(isSubtitles("TITLE: x", "film.edl")).toBe(false);
	});
	it("by the content when the name doesn't say", () => {
		expect(isSubtitles(`﻿${srt}`, "subs.txt")).toBe(true);
		expect(isSubtitles("WEBVTT\n\n00:01.000 --> 00:02.000\nHi")).toBe(true);
		expect(isSubtitles("TITLE: Timeline 1\nFCM: NON-DROP FRAME\n")).toBe(false);
	});
});

describe("parseSubtitles", () => {
	it("every cue a point marker at its start in the Subtitles category, sorted by time", () => {
		const list = parseSubtitles(srt, rate25, "Wheelie");
		expect(list.markers.map((m) => [m.name, m.at, m.duration])).toEqual([
			["wheelie weltrekord", "00:00:00:00", 0],
			["kurz", "00:00:00:13", 0],
			["mit 60€ klapprad", "00:00:01:10", 0],
		]);
	});

	it("with ranges, every cue a range marker from its in to its out", () => {
		const list = parseSubtitles(srt, rate25, "Wheelie", { ranges: true });
		expect(list).toMatchObject({
			format: "subtitles",
			title: "Wheelie",
			frameRate: rate25,
			tracks: [],
		});
		expect(list.markers).toEqual([
			{
				name: "wheelie weltrekord",
				note: null,
				at: "00:00:00:00",
				duration: 35,
				host: "Subtitles",
				label: "",
			},
			// tags gone; shorter than a frame is still one frame long
			expect.objectContaining({ name: "kurz", at: "00:00:00:13", duration: 1 }),
			// lines joined, the euro sign kept
			expect.objectContaining({ name: "mit 60€ klapprad", at: "00:00:01:10", duration: 23 }),
		]);
	});

	it("reads WebVTT: header, notes, cue ids and settings, hours left out", () => {
		const vtt = [
			"WEBVTT - a title",
			"",
			"NOTE a comment",
			"with two lines",
			"",
			"STYLE",
			"::cue { color: yellow }",
			"",
			"intro",
			"00:01.000 --> 00:02.500 align:start position:10%",
			"<v Anna>Hallo &amp; willkommen</v>",
			"",
			"01:00:00.000 --> 01:00:01.000",
			"{\\an8}Oben",
		].join("\n");
		expect(parseSubtitles(vtt, rate25, "", { ranges: true }).markers).toEqual([
			expect.objectContaining({ name: "Hallo & willkommen", at: "00:00:01:00", duration: 38 }),
			expect.objectContaining({ name: "Oben", at: "01:00:00:00", duration: 25 }),
		]);
	});

	it("drop-frame timecodes at 29.97", () => {
		const list = parseSubtitles("1\n00:10:00,000 --> 00:10:01,000\nX\n", rate2997df, "", {
			ranges: true,
		});
		// 600 s at 29.97 = frame 17982, which drop-frame counts as 00:10:00;00
		expect(list.markers[0]).toMatchObject({ at: "00:10:00;00", duration: 30 });
		expect(cutListMarkers(list, rate2997df)[0]!.frame).toBe(17982);
	});

	it("leaves out cues without text; a long text is shortened, the note keeps it", () => {
		const long = "a".repeat(600);
		const list = parseSubtitles(
			`1\n00:00:01,000 --> 00:00:02,000\n\n2\n00:00:03,000 --> 00:00:04,000\n${long}\n`,
			rate25,
		);
		expect(list.markers).toHaveLength(1);
		expect(list.markers[0]!.name).toHaveLength(500);
		expect(list.markers[0]!.note).toBe(long);
	});

	it("fails without cues, and for times past 24 hours", () => {
		expect(() => parseSubtitles("just text\n", rate25)).toThrow(CutListError);
		expect(() => parseSubtitles("1\n24:00:00,000 --> 24:00:01,000\nX\n", rate25)).toThrow(
			"starts too late",
		);
	});
});

describe("placing subtitles", () => {
	const timing = { frameRate: rate25, startFrameIndex: 90_000, durationFrameCount: 25 * 60 };

	it("subtitles from 0:00 land at the start of a timeline that starts at 01:00:00:00", () => {
		const markers = placeCutListMarkers(timing, parseSubtitles(srt, rate25));
		expect(markers.map((m) => m.frame)).toEqual([90_000, 90_013, 90_035]);
		expect(markers[0]!.category).toEqual({ name: "Subtitles", color: "#94a3b8" });
	});

	it("subtitles in the timeline's timecodes stay where they are", () => {
		const list = parseSubtitles("1\n01:00:02,000 --> 01:00:03,000\nX\n", rate25, "", {
			ranges: true,
		});
		expect(placeCutListMarkers(timing, list)[0]).toMatchObject({ frame: 90_050, duration: 25 });
	});
});

describe("subtitle tracks", () => {
	it("the cues in seconds, lines kept, sorted by start", () => {
		expect(parseSubtitleCues(srt)).toEqual([
			{ start: 0, end: 1.4, text: "wheelie weltrekord" },
			{ start: 0.5, end: 0.52, text: "kurz" },
			{ start: 1.4, end: 2.3, text: "mit 60€\nklapprad" },
		]);
	});

	const cue = (start: number, end = start + 1) => ({ start, end, text: "x" });
	const video = { duration: 60, timelineStart: 3600 };

	it("cues from 0:00 stay; past the end they go, the last one ends with the video", () => {
		expect(placeSubtitleCues([cue(1), cue(59.5, 61), cue(70)], video)).toEqual([
			cue(1),
			cue(59.5, 60),
		]);
	});

	it("cues in the timeline's timecodes move to the video's start", () => {
		expect(placeSubtitleCues([cue(3602)], video)).toEqual([cue(2)]);
		// another hour than the timeline's: back by whole hours
		expect(placeSubtitleCues([cue(36_005)], video)).toEqual([cue(5)]);
	});

	it("fails when no cue is inside the video", () => {
		expect(() => placeSubtitleCues([cue(3700)], video)).toThrow(CutListError);
	});
});

describe("formatSubtitleFile", () => {
	const cues = [
		{ start: 0, end: 1.4, text: "eins\n\n  zwei -->  " },
		{ start: 3661.0005, end: 3661.0005, text: "<b> & </b>" },
		{ start: 5, end: 6, text: " \n " },
	];

	it("writes SRT: numbered, comma times, CRLF, no blank line inside a cue", () => {
		expect(formatSubtitleFile(cues, "srt")).toBe(
			"1\r\n00:00:00,000 --> 00:00:01,400\r\neins\r\nzwei ->\r\n\r\n" +
				"2\r\n01:01:01,001 --> 01:01:01,002\r\n<b> & </b>\r\n",
		);
	});

	it("writes WebVTT: a header, dot times, markup escaped", () => {
		expect(formatSubtitleFile(cues, "vtt")).toBe(
			"WEBVTT\n\n1\n00:00:00.000 --> 00:00:01.400\neins\nzwei -&gt;\n\n" +
				"2\n01:01:01.001 --> 01:01:01.002\n&lt;b&gt; &amp; &lt;/b&gt;\n",
		);
	});

	it("reads back as the same cues", () => {
		const text = { start: 2, end: 3.5, text: "a < b\nzwei" };
		for (const format of ["srt", "vtt"] as const) {
			expect(parseSubtitleCues(formatSubtitleFile([text], format))).toEqual([text]);
		}
	});
});

describe("subtitleMarkerText", () => {
	it("reads the category the marker export writes, the title and the description below", () => {
		expect(subtitleMarkerText("[Grading] Too warm\nthe sky\nand the face")).toEqual({
			category: "Grading",
			name: "Too warm",
			description: "the sky\nand the face",
		});
	});

	it("takes a marker with only its category", () => {
		expect(subtitleMarkerText("[Avid Green]")).toEqual({
			category: "Avid Green",
			name: "",
			description: null,
		});
	});

	it("without a category, the whole text is the title", () => {
		expect(subtitleMarkerText("mit 60€\nklapprad")).toEqual({
			category: null,
			name: "mit 60€ klapprad",
			description: null,
		});
	});

	it("never brings a Done category, and keeps its text", () => {
		expect(subtitleMarkerText("[done] cut").category).toBeNull();
		expect(subtitleMarkerText("[done] cut").name).toBe("[done] cut");
	});
});

describe("subtitle categories on import", () => {
	it("land in the named category, the rest in Subtitles", () => {
		const file =
			"1\n00:00:01,000 --> 00:00:02,000\n[Grading] Too warm\n\n2\n00:00:03,000 --> 00:00:04,000\nHallo\n";
		const list = parseSubtitles(file, rate25);
		const placed = placeCutListMarkers(
			{ startFrameIndex: 90_000, durationFrameCount: 250, frameRate: rate25 },
			list,
		);
		expect(placed.map((m) => [m.name, m.category])).toEqual([
			["Too warm", { name: "Grading", color: "#94a3b8" }],
			["Hallo", { name: "Subtitles", color: "#94a3b8" }],
		]);
	});
});
