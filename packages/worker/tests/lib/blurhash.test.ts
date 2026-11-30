import { describe, expect, it } from "vitest";
import { BLURHASH_WIDTH, blurhashOf } from "../../src/lib/blurhash.ts";

/** A plain grey RGBA frame, BLURHASH_WIDTH wide */
const greyFrame = (height: number) => Buffer.alloc(BLURHASH_WIDTH * height * 4, 128);

describe("blurhashOf", () => {
	it("encodes a frame with components following the aspect ratio", () => {
		const hash = blurhashOf(greyFrame(18))!;
		// size flag, max AC, 4 chars DC, 2 per AC component; first character, base 83: (componentsX - 1) + (componentsY - 1) * 9; 5×3 → 22 → "M"
		expect(hash[0]).toBe("M");
		expect(hash).toHaveLength(6 + 2 * (5 * 3 - 1));
	});

	it("uses more vertical components for portrait frames", () => {
		const hash = blurhashOf(greyFrame(57))!;
		// 3×5 → 2 + 4 * 9 = 38 → "c"
		expect(hash[0]).toBe("c");
	});

	it("returns null for less than one row", () => {
		expect(blurhashOf(Buffer.alloc(10))).toBeNull();
	});
});
