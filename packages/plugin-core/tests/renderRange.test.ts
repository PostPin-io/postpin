import { describe, expect, it } from "vitest";
import type { TimelineSnapshot } from "@postpin-io/shared/types/TimelineSnapshot";
import type { RenderRangeInfo } from "../src/bridge.ts";
import { formatRange, resolveRange, trimSnapshot } from "../src/renderRange.ts";

const frameRate = { fpsNumerator: 25, fpsDenominator: 1, dropFrame: false };
// 01:00:00:00 to 01:10:00:00 at 25 fps
const info: RenderRangeInfo = {
	frameRate,
	timeline: { start: 90_000, end: 105_000 },
	inOut: { start: 90_250, end: 91_000 },
};
const choice = (inText: string, outText: string, useInOut = false) => ({
	useInOut,
	inText,
	outText,
});

describe("resolveRange", () => {
	it("takes the program's In and Out points", () => {
		expect(resolveRange(choice("", "", true), info)).toEqual({ range: info.inOut });
	});

	it("renders the whole timeline when the program has no In and Out points", () => {
		expect(resolveRange(choice("01:00:01:00", "", true), { ...info, inOut: null })).toEqual({
			range: null,
		});
	});

	it("renders the whole timeline when both fields are empty", () => {
		expect(resolveRange(choice(" ", ""), info)).toEqual({ range: null });
	});

	it("renders up to and with the Out frame", () => {
		expect(resolveRange(choice("01:00:10:00", "01:00:39:24"), info)).toEqual({
			range: { start: 90_250, end: 91_000 },
		});
	});

	it("starts at the timeline's start or ends at its end for an empty field", () => {
		expect(resolveRange(choice("", "01:00:39:24"), info)).toEqual({
			range: { start: 90_000, end: 91_000 },
		});
		expect(resolveRange(choice("01:00:10:00", ""), info)).toEqual({
			range: { start: 90_250, end: 105_000 },
		});
	});

	it("takes timecodes without separators", () => {
		expect(resolveRange(choice("1001000", ""), info)).toEqual({
			range: { start: 90_250, end: 105_000 },
		});
	});

	it("says which field isn't a timecode", () => {
		expect(resolveRange(choice("soon", ""), info).error).toMatch(/^In /);
		expect(resolveRange(choice("", "01:00:00:30"), info).error).toMatch(/^Out /);
	});

	it("wants Out after In", () => {
		expect(resolveRange(choice("01:00:10:00", "01:00:09:24"), info).error).toBe(
			"Out has to come after In.",
		);
	});

	it("keeps typed timecodes on the timeline", () => {
		expect(resolveRange(choice("00:59:59:24", ""), info).error).toBe(
			"In is before the timeline's start (01:00:00:00).",
		);
		expect(resolveRange(choice("01:10:00:00", ""), info).error).toBe(
			"In is after the timeline's end (01:09:59:24).",
		);
		expect(resolveRange(choice("", "02:00:00:00"), info).error).toBe(
			"Out is after the timeline's end (01:09:59:24).",
		);
		expect(resolveRange(choice("", "00:59:59:24"), info).error).toBe(
			"Out is before the timeline's start (01:00:00:00).",
		);
		// the last frame is still on it
		expect(resolveRange(choice("01:09:59:24", "01:09:59:24"), info)).toEqual({
			range: { start: 104_999, end: 105_000 },
		});
	});

	it("leaves out a range that is the whole timeline", () => {
		expect(resolveRange(choice("01:00:00:00", "01:09:59:24"), info)).toEqual({ range: null });
	});
});

describe("formatRange", () => {
	it("shows the last frame rendered as Out", () => {
		expect(formatRange({ start: 90_250, end: 91_000 }, info)).toBe("01:00:10:00 – 01:00:39:24");
	});
});

describe("trimSnapshot", () => {
	const clip = (id: string, start: number, duration: number, mediaId: string | null = "m1") => ({
		id,
		name: id,
		mediaId,
		startFrameIndex: start,
		durationFrameCount: duration,
		sourceStartFrameIndex: mediaId ? 1000 : null,
		speed: 1,
		metadata: {},
		color: null,
	});
	const snapshot: TimelineSnapshot = {
		id: "t",
		name: "Edit",
		frameRate,
		startFrameIndex: 90_000,
		durationFrameCount: 300,
		metadata: {},
		mediaItems: [
			{
				id: "m1",
				name: "A001",
				type: "video",
				filePath: "/a.mov",
				// 50 fps media: one timeline frame is two source frames
				frameRate: { fpsNumerator: 50, fpsDenominator: 1, dropFrame: false },
				startTimecode: "00:00:00:00",
				metadata: {},
			},
			{
				id: "m2",
				name: "B001",
				type: "video",
				filePath: "/b.mov",
				frameRate,
				startTimecode: "00:00:00:00",
				metadata: {},
			},
		],
		tracks: [
			{
				id: "v1",
				type: "video",
				name: "V1",
				clips: [
					clip("before", 90_000, 100, "m2"),
					clip("across-start", 90_100, 100),
					clip("inside", 90_200, 20, null),
					clip("across-end", 90_220, 80),
				],
			},
		],
	};

	it("starts and ends the snapshot at the range and cuts the clips to it", () => {
		const trimmed = trimSnapshot(snapshot, { start: 90_150, end: 90_250 });
		expect(trimmed.startFrameIndex).toBe(90_150);
		expect(trimmed.durationFrameCount).toBe(100);
		expect(trimmed.tracks[0]!.clips).toEqual([
			{ ...clip("across-start", 90_150, 50), sourceStartFrameIndex: 1100 },
			clip("inside", 90_200, 20, null),
			clip("across-end", 90_220, 30),
		]);
		// m2's only clip is outside
		expect(trimmed.mediaItems.map((m) => m.id)).toEqual(["m1"]);
	});
});
