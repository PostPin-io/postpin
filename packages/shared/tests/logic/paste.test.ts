import { describe, expect, it } from "vitest";
import {
	fitToTimeline,
	frameScale,
	isPartlyInTimeline,
	placePasted,
	sameFrameRate,
} from "../../src/logic/paste.ts";

const fps = (fpsNumerator: number, fpsDenominator = 1) => ({
	fpsNumerator,
	fpsDenominator,
	dropFrame: false,
});

// 100 frames from 86400: 86400 … 86499
const timeline = { startFrameIndex: 86400, durationFrameCount: 100 };

describe("sameFrameRate", () => {
	it("compares the rate, not the numbers", () => {
		expect(sameFrameRate(fps(25), fps(50, 2))).toBe(true);
		expect(sameFrameRate(fps(24000, 1001), fps(24))).toBe(false);
		expect(sameFrameRate(fps(25), fps(50))).toBe(false);
	});
});

describe("frameScale", () => {
	it("only converts when asked and both rates are known", () => {
		expect(frameScale(fps(25), fps(50), "convert")).toBe(2);
		expect(frameScale(fps(25), fps(50), "keep")).toBe(1);
		expect(frameScale(fps(25), fps(50), undefined)).toBe(1);
		expect(frameScale(null, fps(50), "convert")).toBe(1);
	});
});

describe("placePasted", () => {
	it("puts the earliest at the anchor and keeps the distances", () => {
		const ranges = [
			{ frame: 130, duration: 0 },
			{ frame: 100, duration: 10 },
		];
		expect(placePasted(ranges, 1000)).toEqual([
			{ frame: 1030, duration: 0 },
			{ frame: 1000, duration: 10 },
		]);
	});

	it("scales distances and lengths, a range stays a range", () => {
		const ranges = [
			{ frame: 100, duration: 0 },
			{ frame: 110, duration: 1 },
		];
		expect(placePasted(ranges, 0, 2)).toEqual([
			{ frame: 0, duration: 0 },
			{ frame: 20, duration: 2 },
		]);
		expect(placePasted(ranges, 0, 0.4)).toEqual([
			{ frame: 0, duration: 0 },
			{ frame: 4, duration: 1 },
		]);
	});
});

describe("fitToTimeline", () => {
	it.each([
		["on the timeline: unchanged", { frame: 86450, duration: 10 }, { frame: 86450, duration: 10 }],
		[
			"a point after the end: on the last frame",
			{ frame: 86600, duration: 0 },
			{ frame: 86499, duration: 0 },
		],
		[
			"a range after the end: ends on the last frame",
			{ frame: 86600, duration: 10 },
			{ frame: 86490, duration: 10 },
		],
		[
			"a range running past the end: shortened",
			{ frame: 86495, duration: 10 },
			{ frame: 86495, duration: 5 },
		],
		[
			"longer than the timeline: the whole timeline",
			{ frame: 86600, duration: 500 },
			{ frame: 86400, duration: 100 },
		],
		[
			"a point before the start: on the first frame",
			{ frame: 10, duration: 0 },
			{ frame: 86400, duration: 0 },
		],
		[
			"a range before the start: starts on the first frame",
			{ frame: 10, duration: 10 },
			{ frame: 86400, duration: 10 },
		],
		[
			"a range running into the timeline: shortened",
			{ frame: 86395, duration: 10 },
			{ frame: 86400, duration: 5 },
		],
	])("%s", (_, range, fitted) => {
		expect(fitToTimeline(range, timeline)).toEqual(fitted);
	});
});

describe("isPartlyInTimeline", () => {
	it.each([
		["on the timeline", { frame: 86450, duration: 10 }, false],
		["running past the end", { frame: 86495, duration: 10 }, true],
		["starting on the last frame", { frame: 86499, duration: 2 }, true],
		["after the end", { frame: 86500, duration: 10 }, false],
		["a point after the end", { frame: 86600, duration: 0 }, false],
		["running into the timeline", { frame: 86395, duration: 10 }, true],
		["longer than the timeline", { frame: 86300, duration: 500 }, true],
	])("%s: %s", (_, range, partly) => {
		expect(isPartlyInTimeline(range, timeline)).toBe(partly);
	});
});
