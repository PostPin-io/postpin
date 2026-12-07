import { describe, expect, it } from "vitest";
import { matchesSearch, searchKey } from "#lib/search.ts";

describe("matchesSearch", () => {
	it("finds umlauts whatever Unicode form either side uses", () => {
		const decomposed = "Spitzengefühl Größe".normalize("NFD");
		expect(matchesSearch(decomposed, "gefühl")).toBe(true);
		expect(matchesSearch(decomposed, "GRÖ")).toBe(true);
		expect(matchesSearch("Spitzengefühl", "gefühl".normalize("NFD"))).toBe(true);
	});

	it("ignores case and outer spaces", () => {
		expect(matchesSearch("Final Cut ÄÖÜ", "  äöü ")).toBe(true);
		expect(matchesSearch("Final Cut", "rough")).toBe(false);
	});

	it("matches everything for an empty search", () => {
		expect(matchesSearch("anything", "")).toBe(true);
	});
});

describe("searchKey", () => {
	it("puts decomposed and composed text into the same form", () => {
		expect(searchKey("Ü".normalize("NFD"))).toBe(searchKey("ü"));
	});
});
