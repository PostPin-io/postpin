import { describe, expect, it } from "vitest";
import { decode } from "blurhash";
import { blurhashDataUrl } from "../../../../../src/lib/components/media/blurhash.ts";

// a real hash from a thumbnail, 5×3 components
const HASH = "M-E|PURjWBoffPXYa_oea#aztSoMkCayfj";

const bmpBytes = (url: string) => Buffer.from(url.replace("data:image/bmp;base64,", ""), "base64");

describe("blurhashDataUrl", () => {
	it("is a 24-bit top-down BMP of the requested size", () => {
		const bmp = bmpBytes(blurhashDataUrl(HASH, 16, 9)!);
		expect(bmp.toString("latin1", 0, 2)).toBe("BM");
		expect(bmp.readUInt32LE(2)).toBe(bmp.length);
		expect(bmp.readInt32LE(18)).toBe(16);
		expect(bmp.readInt32LE(22)).toBe(-9);
		expect(bmp.readUInt16LE(28)).toBe(24);
		expect(bmp.length).toBe(54 + 16 * 3 * 9);
	});

	it("holds the decoded pixels, as BGR, row by row from the top", () => {
		const pixels = decode(HASH, 16, 9);
		const bmp = bmpBytes(blurhashDataUrl(HASH, 16, 9)!);
		for (const [x, y] of [
			[0, 0],
			[15, 0],
			[7, 4],
			[0, 8],
			[15, 8],
		] as const) {
			const p = (y * 16 + x) * 4;
			const o = 54 + y * 48 + x * 3;
			expect([bmp[o + 2], bmp[o + 1], bmp[o]]).toEqual([pixels[p], pixels[p + 1], pixels[p + 2]]);
		}
	});

	it("pads the rows to four bytes", () => {
		// 5 pixels are 15 bytes, padded to 16
		const bmp = bmpBytes(blurhashDataUrl(HASH, 5, 3)!);
		expect(bmp.length).toBe(54 + 16 * 3);
	});

	it("is null for something that isn't a blurhash", () => {
		expect(blurhashDataUrl("nope")).toBeNull();
	});
});
