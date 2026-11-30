import { describe, expect, it } from "vitest";
import { formatTimecode } from "@postpin-io/shared/logic/timecode";
import { formatSubtitleFile, parseSubtitles } from "@postpin-io/shared/logic/subtitles";
import {
	markersToCues,
	subtitleText,
	type SubtitleMarker,
} from "#lib/components/review/markers/export/subtitles.ts";

const rate25 = { fpsNumerator: 25, fpsDenominator: 1, dropFrame: false };
const rate2997df = { fpsNumerator: 30000, fpsDenominator: 1001, dropFrame: true };
const hour25 = 25 * 3600;

const marker = (m: Partial<SubtitleMarker>): SubtitleMarker => ({
	frame: hour25,
	duration: 0,
	name: "Title",
	description: null,
	category: null,
	...m,
});

describe("subtitleText", () => {
	it("puts the category before the title, the description below", () => {
		expect(
			subtitleText(
				marker({
					category: { name: "Grading" },
					description: "Too warm",
				}),
			),
		).toBe("[Grading] Title\nToo warm");
	});

	it("leaves out a title the subtitle import shortened", () => {
		const text = "a ".repeat(300).trim();
		expect(subtitleText(marker({ name: `${text.slice(0, 499)}…`, description: text }))).toBe(text);
	});

	it("is the category alone for a marker without title and description", () => {
		expect(subtitleText(marker({ name: " ", category: { name: "Grading" } }))).toBe("[Grading]");
	});

	it("is empty without category, title and description", () => {
		expect(subtitleText(marker({ name: "" }))).toBe("");
	});
});

describe("markersToCues", () => {
	const timing = { frameRate: rate25, startFrame: hour25, frameCount: 250 };

	it("counts from the start of the video, point markers last a second, ranges to their out", () => {
		expect(
			markersToCues(
				[
					marker({ frame: hour25 + 50, duration: 10, name: "B" }),
					marker({ frame: hour25 + 25, name: "A" }),
				],
				timing,
			),
		).toEqual([
			{ start: 1, end: 2, text: "A" },
			{ start: 2, end: 2.4, text: "B" },
		]);
	});

	it("leaves out markers outside the video and ends the last one with it", () => {
		expect(
			markersToCues(
				[
					marker({ frame: hour25 - 1, name: "before" }),
					marker({ frame: hour25 + 245, name: "end" }),
					marker({ frame: hour25 + 250, name: "after" }),
				],
				timing,
			),
		).toEqual([{ start: 9.8, end: 10, text: "end" }]);
	});

	it("keeps overlapping markers overlapping", () => {
		const cues = markersToCues(
			[
				marker({ frame: hour25, duration: 50, name: "A" }),
				marker({ frame: hour25 + 25, name: "B" }),
			],
			timing,
		);
		expect(cues.map((c) => [c.start, c.end])).toEqual([
			[0, 2],
			[1, 2],
		]);
	});

	it("uses real time at drop-frame rates and comes back as the same frames", () => {
		const start = 107_892; // 01:00:00;00
		const frames = [0, 1, 1799, 17_982, 50_000];
		const cues = markersToCues(
			frames.map((f) => marker({ frame: start + f, name: `at ${f}` })),
			{ frameRate: rate2997df, startFrame: start, frameCount: 0 },
		);
		expect(cues[3]!.start).toBeCloseTo((17_982 * 1001) / 30_000, 9);
		const parsed = parseSubtitles(formatSubtitleFile(cues, "srt"), rate2997df);
		expect(parsed.markers.map((m) => m.at)).toEqual(
			frames.map((f) => formatTimecode(f, rate2997df)),
		);
	});
});

describe("export and import again", () => {
	it("brings back category, title and description", () => {
		const markers = [
			marker({
				frame: hour25 + 25,
				name: "Too warm",
				description: "sky\nface",
				category: { name: "Grading" },
			}),
			marker({ frame: hour25 + 50, name: "", category: { name: "Avid Green" } }),
		];
		for (const format of ["srt", "vtt"] as const) {
			const cues = markersToCues(markers, {
				frameRate: rate25,
				startFrame: hour25,
				frameCount: 250,
			});
			const list = parseSubtitles(formatSubtitleFile(cues, format), rate25);
			expect(list.markers.map((m) => [m.at, m.label, m.name, m.note])).toEqual([
				["00:00:01:00", "Grading", "Too warm", "sky\nface"],
				["00:00:02:00", "Avid Green", "", null],
			]);
		}
	});
});
