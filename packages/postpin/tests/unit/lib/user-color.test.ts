import { describe, expect, it } from "vitest";
import { userColor, userHue } from "#lib/user-color.ts";

describe("userHue", () => {
	it("is the same for the same id, every time", () => {
		const id = "cmh2k9x0a0000abcd1234efgh";
		expect(userHue(id)).toBe(userHue(id));
		// Pinned: a change here would recolor every account
		expect(userHue(id)).toBe(302);
	});

	it("is a hue on the circle", () => {
		for (const id of ["", "a", "user-1", "x".repeat(200), "Jänsch"]) {
			const hue = userHue(id);
			expect(Number.isInteger(hue)).toBe(true);
			expect(hue).toBeGreaterThanOrEqual(0);
			expect(hue).toBeLessThan(360);
		}
	});

	it("tells ids that differ by one letter apart", () => {
		expect(userHue("cmh2k9x0a0000abcd1234efgh")).not.toBe(userHue("cmh2k9x0a0000abcd1234efgi"));
	});

	it("spreads ids around the whole circle", () => {
		const sixths = new Set(
			Array.from({ length: 300 }, (_, i) => Math.floor(userHue(`user-${i}`) / 60)),
		);
		expect(sixths.size).toBe(6);
	});
});

describe("userColor", () => {
	it("varies only the hue", () => {
		expect(userColor(0)).toBe("oklch(0.55 0.14 0)");
		expect(userColor(210)).toBe("oklch(0.55 0.14 210)");
	});
});
