import { describe, expect, it } from "vitest";
import {
	markerAtPlayhead,
	settleSheet,
	sheetHeights,
	isVerticalLayout,
} from "#lib/components/review/vertical-view.ts";

describe("isVerticalLayout", () => {
	const upright = { phonePortrait: true, aspect: 9 / 16, screening: false };

	it("takes a portrait picture on an upright phone", () => {
		expect(isVerticalLayout(upright)).toBe(true);
		expect(isVerticalLayout({ ...upright, aspect: 4 / 5 })).toBe(true);
	});

	it("leaves landscape, square and unknown pictures alone", () => {
		expect(isVerticalLayout({ ...upright, aspect: 16 / 9 })).toBe(false);
		expect(isVerticalLayout({ ...upright, aspect: 1 })).toBe(false);
		expect(isVerticalLayout({ ...upright, aspect: null })).toBe(false);
		expect(isVerticalLayout({ ...upright, aspect: 0 })).toBe(false);
	});

	it("is only for phones held upright, and not during a screening", () => {
		expect(isVerticalLayout({ ...upright, phonePortrait: false })).toBe(false);
		expect(isVerticalLayout({ ...upright, screening: true })).toBe(false);
	});
});

describe("markerAtPlayhead", () => {
	const m = (id: string, frame: number, duration = 0) => ({ id, frame, duration });

	it("has none before the first marker", () => {
		expect(markerAtPlayhead([m("a", 10)], 9)).toBeNull();
		expect(markerAtPlayhead([], 9)).toBeNull();
	});

	it("shows the marker on the playhead, then the last one passed", () => {
		const markers = [m("a", 10), m("b", 50)];
		expect(markerAtPlayhead(markers, 10)?.id).toBe("a");
		expect(markerAtPlayhead(markers, 30)?.id).toBe("a");
		expect(markerAtPlayhead(markers, 80)?.id).toBe("b");
	});

	it("prefers a range the playhead is in over a later marker passed", () => {
		const markers = [m("range", 10, 100), m("point", 20)];
		expect(markerAtPlayhead(markers, 20)?.id).toBe("point");
		expect(markerAtPlayhead(markers, 40)?.id).toBe("range");
		expect(markerAtPlayhead(markers, 110)?.id).toBe("point");
	});

	it("doesn't depend on the order of the list", () => {
		expect(markerAtPlayhead([m("b", 50), m("a", 10)], 60)?.id).toBe("b");
	});
});

describe("sheet", () => {
	const heights = sheetHeights(800, 60);

	it("opens halfway, or up to the header", () => {
		expect(heights).toEqual({ closed: 0, half: 440, full: 740 });
	});

	it("settles at the nearest height after a slow drag", () => {
		expect(settleSheet(100, 0, heights)).toBe("closed");
		expect(settleSheet(400, 0.1, heights)).toBe("half");
		expect(settleSheet(700, -0.1, heights)).toBe("full");
	});

	it("goes on to the next height after a fling", () => {
		expect(settleSheet(100, 1, heights)).toBe("half");
		expect(settleSheet(460, 1, heights)).toBe("full");
		expect(settleSheet(700, -1, heights)).toBe("half");
		expect(settleSheet(400, -1, heights)).toBe("closed");
	});

	it("stays at the end it was flung past", () => {
		expect(settleSheet(740, 1, heights)).toBe("full");
		expect(settleSheet(0, -1, heights)).toBe("closed");
	});
});
