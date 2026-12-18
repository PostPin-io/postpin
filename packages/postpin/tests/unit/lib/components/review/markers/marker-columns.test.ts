import { describe, expect, it } from "vitest";
import {
	COLUMN_GAP,
	DEFAULT_MARKER_COLUMNS,
	END_WIDTH,
	fitMarkerColumns,
	LEAD_WIDTH,
	markerGridTemplate,
	markerRowSizeFor,
	markerTitleOffset,
	ROW_PADDING_LEFT,
	ROW_PADDING_RIGHT,
	TITLE_MIN_WIDTH,
	type MarkerColumnId,
} from "#lib/components/review/markers/marker-columns.ts";
import {
	parseMarkerColumns,
	parseMarkerRowSize,
} from "#lib/components/review/markers/marker-columns.svelte.ts";

const ids = (shown: ReturnType<typeof fitMarkerColumns>["shown"]) =>
	shown.map((c) => (c === "title" ? "title" : c.id));

/** The width the fixed parts take: padding, lead, title, end and their gaps */
const BASE =
	ROW_PADDING_LEFT + ROW_PADDING_RIGHT + LEAD_WIDTH + END_WIDTH + TITLE_MIN_WIDTH + 2 * COLUMN_GAP;

describe("fitMarkerColumns", () => {
	const all: MarkerColumnId[] = [
		"timecode",
		"duration",
		"shared",
		"author",
		"responses",
		"category",
		"createdAt",
		"updatedAt",
	];

	it("puts the timecode before the title and the rest after it, in their own order", () => {
		const { shown, dropped } = fitMarkerColumns(2000, ["category", "timecode", "author"]);
		expect(ids(shown)).toEqual(["timecode", "title", "author", "category"]);
		expect(dropped).toEqual([]);
	});

	it("shows only the title when nothing is picked", () => {
		expect(ids(fitMarkerColumns(600, []).shown)).toEqual(["title"]);
	});

	it("drops columns by their drop order once the list is too narrow", () => {
		// room for the timecode (80) and the author (16) with their gaps, not the responses (32)
		const width = BASE + 80 + COLUMN_GAP + 16 + COLUMN_GAP + 10;
		const { shown, dropped } = fitMarkerColumns(width, ["timecode", "author", "responses"]);
		expect(ids(shown)).toEqual(["timecode", "title", "author"]);
		expect(dropped.map((c) => c.id)).toEqual(["responses"]);
	});

	it("keeps a later narrow column when an earlier wide one doesn't fit", () => {
		// the category (88) doesn't fit, the shared globe (16) still does
		const width = BASE + 16 + COLUMN_GAP + 40;
		const { shown, dropped } = fitMarkerColumns(width, ["shared", "category"]);
		expect(ids(shown)).toEqual(["title", "shared"]);
		expect(dropped.map((c) => c.id)).toEqual(["category"]);
	});

	it("leaves the title its minimum: a list narrower than that shows no columns", () => {
		const { shown, dropped } = fitMarkerColumns(BASE - 50, all);
		expect(ids(shown)).toEqual(["title"]);
		expect(dropped).toHaveLength(all.length);
	});

	it("shows all picked columns before the list was measured", () => {
		expect(fitMarkerColumns(0, all).dropped).toEqual([]);
	});

	it("leaves out Shared for guests, without counting it as dropped", () => {
		const { shown, dropped } = fitMarkerColumns(2000, ["shared", "author"], { guest: true });
		expect(ids(shown)).toEqual(["title", "author"]);
		expect(dropped).toEqual([]);
	});
});

describe("markerGridTemplate and markerTitleOffset", () => {
	it("lines the title up after the lead and the columns before it", () => {
		const { shown } = fitMarkerColumns(2000, ["timecode", "author"]);
		expect(markerGridTemplate(shown)).toBe(
			`${LEAD_WIDTH}px 80px minmax(${TITLE_MIN_WIDTH}px, 1fr) 16px ${END_WIDTH}px`,
		);
		expect(markerTitleOffset(shown)).toBe(
			ROW_PADDING_LEFT + LEAD_WIDTH + COLUMN_GAP + 80 + COLUMN_GAP,
		);
	});

	it("starts the title right after the lead without a timecode", () => {
		const { shown } = fitMarkerColumns(2000, ["author"]);
		expect(markerTitleOffset(shown)).toBe(ROW_PADDING_LEFT + LEAD_WIDTH + COLUMN_GAP);
	});
});

describe("parseMarkerColumns", () => {
	it("is the default when nothing is stored, or nothing readable", () => {
		expect(parseMarkerColumns(null)).toEqual(DEFAULT_MARKER_COLUMNS);
		expect(parseMarkerColumns("not json")).toEqual(DEFAULT_MARKER_COLUMNS);
		expect(parseMarkerColumns('{"a":1}')).toEqual(DEFAULT_MARKER_COLUMNS);
	});

	it("keeps an empty pick: the user switched every column off", () => {
		expect(parseMarkerColumns("[]")).toEqual([]);
	});

	it("drops unknown ids and puts the rest in the columns' order", () => {
		expect(parseMarkerColumns('["category","gone",42,"timecode"]')).toEqual([
			"timecode",
			"category",
		]);
	});
});

describe("parseMarkerRowSize", () => {
	it("keeps a stored size", () => {
		expect(parseMarkerRowSize("small")).toBe("small");
		expect(parseMarkerRowSize("large")).toBe("large");
		expect(parseMarkerRowSize("xlarge")).toBe("xlarge");
	});

	it("is null when nothing, or something unknown, is stored", () => {
		expect(parseMarkerRowSize(null)).toBeNull();
		expect(parseMarkerRowSize("huge")).toBeNull();
	});
});

describe("markerRowSizeFor", () => {
	it("starts the team at medium and share-link guests at large", () => {
		expect(markerRowSizeFor(null, false)).toBe("medium");
		expect(markerRowSizeFor(null, true)).toBe("large");
	});

	it("keeps a picked size for both", () => {
		expect(markerRowSizeFor("small", false)).toBe("small");
		expect(markerRowSizeFor("small", true)).toBe("small");
	});
});
