import { describe, expect, it } from "vitest";
import { parseEdl } from "@postpin-io/shared/logic/edl";
import { RESOLVE_MARKER_COLORS } from "@postpin-io/shared/logic/marker-categories";
import {
	closestResolveColor,
	edlMarkerName,
	formatMarkerEdl,
	type EdlMarker,
} from "#lib/components/review/markers/export/edl.ts";

const rate25 = { fpsNumerator: 25, fpsDenominator: 1, dropFrame: false };
const rate2997df = { fpsNumerator: 30000, fpsDenominator: 1001, dropFrame: true };
const hour25 = 25 * 3600;

const marker = (m: Partial<EdlMarker>): EdlMarker => ({
	frame: hour25,
	duration: 0,
	name: "Title",
	description: null,
	category: null,
	...m,
});

describe("closestResolveColor", () => {
	it("keeps Resolve's own colors", () => {
		for (const [name, hex] of Object.entries(RESOLVE_MARKER_COLORS)) {
			expect(closestResolveColor(hex)).toBe(name);
		}
	});

	it("maps other colors to the nearest", () => {
		expect(closestResolveColor("#ef4444")).toBe("Red");
		expect(closestResolveColor("#22c55e")).toBe("Green");
	});
});

describe("edlMarkerName", () => {
	it("puts category, title and description on one line", () => {
		expect(
			edlMarkerName(
				marker({
					category: { name: "Grading", color: "#fff" },
					description: "Too warm\n\nin the | shadows",
				}),
			),
		).toBe("[Grading] Title – Too warm in the / shadows");
	});

	it("names a marker without any text", () => {
		expect(edlMarkerName(marker({ name: "" }))).toBe("Marker");
	});
});

describe("formatMarkerEdl", () => {
	it("writes Resolve's marker EDL, by timecode", () => {
		const edl = formatMarkerEdl(
			"Cut 3",
			[
				marker({
					frame: hour25 + 50,
					duration: 25,
					name: "B",
					category: { name: "VFX", color: "#fc0000" },
				}),
				marker({ frame: hour25 + 10, name: "A" }),
			],
			rate25,
		);
		expect(edl.split("\r\n")).toEqual([
			"TITLE: Cut 3",
			"FCM: NON-DROP FRAME",
			"",
			"001  001      V     C        01:00:00:10 01:00:00:11 01:00:00:10 01:00:00:11  ",
			" |C:ResolveColorBlue |M:A |D:1",
			"",
			"002  001      V     C        01:00:02:00 01:00:03:00 01:00:02:00 01:00:03:00  ",
			" |C:ResolveColorRed |M:[VFX] B |D:25",
			"",
		]);
	});

	it("writes drop-frame timecode", () => {
		const edl = formatMarkerEdl("T", [marker({ frame: 1800 })], rate2997df);
		expect(edl).toContain("FCM: DROP FRAME");
		expect(edl).toContain("00:01:00;02");
	});

	it("leaves out markers past 24 hours", () => {
		const edl = formatMarkerEdl("T", [marker({ frame: hour25 * 24 })], rate25);
		expect(edl).not.toContain("|M:");
	});

	it("reads back through the EDL import", () => {
		const parsed = parseEdl(
			formatMarkerEdl(
				"T",
				[
					marker({ frame: hour25 + 10, name: "Point" }),
					marker({
						frame: hour25 + 50,
						duration: 25,
						name: "Range",
						category: { name: "X", color: "#00ba00" },
					}),
				],
				rate25,
			),
		);
		expect(parsed.tracks).toEqual([]);
		expect(parsed.markers).toEqual([
			{ name: "Point", note: null, at: "01:00:00:10", duration: 0, host: "Resolve", label: "Blue" },
			{
				name: "[X] Range",
				note: null,
				at: "01:00:02:00",
				duration: 25,
				host: "Resolve",
				label: "Green",
			},
		]);
	});
});
