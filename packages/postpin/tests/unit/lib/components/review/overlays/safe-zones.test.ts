import { describe, expect, it } from "vitest";
import {
	nextSafeZone,
	parseSafeZone,
	SAFE_AREAS,
	SCREEN,
	safeZoneAvailable,
} from "#lib/components/review/overlays/safe-zones.ts";

describe("safe zones", () => {
	it("are offered for portrait pictures only, also when they aren't exactly 9:16", () => {
		expect(safeZoneAvailable(9 / 16)).toBe(true);
		expect(safeZoneAvailable(4 / 5)).toBe(true);
		expect(safeZoneAvailable(1)).toBe(false);
		expect(safeZoneAvailable(16 / 9)).toBe(false);
		expect(safeZoneAvailable(null)).toBe(false);
		expect(safeZoneAvailable(0)).toBe(false);
	});

	it("cycle off → Instagram → TikTok → off", () => {
		expect(nextSafeZone("off")).toBe("instagram");
		expect(nextSafeZone("instagram")).toBe("tiktok");
		expect(nextSafeZone("tiktok")).toBe("off");
	});

	it("parse a stored choice, anything else is off", () => {
		expect(parseSafeZone("tiktok")).toBe("tiktok");
		expect(parseSafeZone("instagram")).toBe("instagram");
		expect(parseSafeZone(null)).toBe("off");
		expect(parseSafeZone("youtube")).toBe("off");
	});

	it("keep every safe area on the screen", () => {
		for (const area of Object.values(SAFE_AREAS)) {
			expect(area.x).toBeGreaterThan(0);
			expect(area.y).toBeGreaterThan(0);
			expect(area.x + area.width).toBeLessThan(SCREEN.width);
			expect(area.y + area.height).toBeLessThan(SCREEN.height);
		}
	});
});
