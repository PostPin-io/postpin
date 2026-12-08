import { describe, expect, it } from "vitest";
import type { ThumbnailImage } from "#lib/components/review/export-view.ts";
import {
	SNAP_PX,
	barPosition,
	frameAtBarX,
	seekTileAt,
	tilePictureRect,
} from "#lib/components/review/player/seek-previews.ts";

// 100 frames from frame 1000 on a 1000px bar: 10px per frame
const timing = { startFrameIndex: 1000, durationFrames: 100 };
const WIDTH = 1000;

describe("barPosition", () => {
	it("puts a frame at its middle", () => {
		expect(barPosition(1000, timing)).toBeCloseTo(0.005);
		expect(barPosition(1050, timing)).toBeCloseTo(0.505);
	});

	it("stays on the bar for frames outside it", () => {
		expect(barPosition(0, timing)).toBe(0);
		expect(barPosition(5000, timing)).toBe(1);
	});
});

describe("frameAtBarX", () => {
	it("maps the position to the frame under it", () => {
		expect(frameAtBarX(0, WIDTH, timing)).toBe(1000);
		expect(frameAtBarX(505, WIDTH, timing)).toBe(1050);
	});

	it("clamps positions beyond the ends to the first and last frame", () => {
		expect(frameAtBarX(-50, WIDTH, timing)).toBe(1000);
		expect(frameAtBarX(WIDTH, WIDTH, timing)).toBe(1099);
		expect(frameAtBarX(WIDTH + 50, WIDTH, timing)).toBe(1099);
	});

	it("lands on a marker within the snap distance", () => {
		// marker 1020 sits at 205px
		expect(frameAtBarX(205 + SNAP_PX, WIDTH, timing, [1020])).toBe(1020);
		expect(frameAtBarX(205 + SNAP_PX + 1, WIDTH, timing, [1020])).toBe(1021);
	});

	it("picks the nearest of two close markers", () => {
		expect(frameAtBarX(212, WIDTH, timing, [1020, 1021])).toBe(1021);
	});

	it("handles a bar that has no width yet", () => {
		expect(frameAtBarX(10, 0, timing)).toBe(1000);
	});
});

describe("seekTileAt", () => {
	const tile = (startTime: number, endTime: number): ThumbnailImage => ({
		url: "sheet.jpg",
		startTime,
		endTime,
		width: 160,
		height: 90,
		coords: { x: startTime * 160, y: 0 },
	});
	const tiles = [tile(0, 1), tile(1, 2), tile(2, 3)];

	it("finds the tile covering the time", () => {
		expect(seekTileAt(tiles, 0)?.startTime).toBe(0);
		expect(seekTileAt(tiles, 1.5)?.startTime).toBe(1);
	});

	it("falls back to the last tile past the end", () => {
		expect(seekTileAt(tiles, 10)?.startTime).toBe(2);
	});

	it("has none without sprites or without a tile size", () => {
		expect(seekTileAt([], 1)).toBeUndefined();
		expect(seekTileAt([{ url: "x.jpg", startTime: 0 }], 0)).toBeUndefined();
	});
});

describe("tilePictureRect", () => {
	const tile = { width: 160, height: 90 };

	it("keeps the whole tile for a picture of its shape, or an unknown one", () => {
		expect(tilePictureRect(tile, 16 / 9)).toEqual({ x: 0, y: 0, width: 160, height: 90 });
		expect(tilePictureRect(tile, undefined)).toEqual({ x: 0, y: 0, width: 160, height: 90 });
		expect(tilePictureRect(tile, NaN)).toEqual({ x: 0, y: 0, width: 160, height: 90 });
	});

	it("cuts the bars above and below a wider picture", () => {
		const rect = tilePictureRect(tile, 2);
		expect(rect).toEqual({ x: 0, y: 5, width: 160, height: 80 });
	});

	it("cuts the bars beside a narrower picture", () => {
		expect(tilePictureRect(tile, 1)).toEqual({ x: 35, y: 0, width: 90, height: 90 });
	});

	it("works for portrait tiles", () => {
		expect(tilePictureRect({ width: 90, height: 160 }, 9 / 16)).toEqual({
			x: 0,
			y: 0,
			width: 90,
			height: 160,
		});
	});
});
