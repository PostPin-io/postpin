import { describe, expect, it } from "vitest";
import {
	parseCategoryTag,
	parseMarkerTags,
	withCategoryTag,
	withMarkerTags,
} from "../src/categoryTag.ts";

const KNOWN = ["VFX", "Color Grade"];

describe("parseCategoryTag", () => {
	it("reads a '#Name' first line and the description after the blank line", () => {
		expect(parseCategoryTag("#VFX\n\nFix the sky", KNOWN)).toEqual({
			categoryName: "VFX",
			description: "Fix the sky",
		});
	});

	it("keeps spaces inside the name and trims around it", () => {
		expect(parseCategoryTag("#  Color Grade  \n\ntext", KNOWN)).toEqual({
			categoryName: "Color Grade",
			description: "text",
		});
	});

	it("reads a tag without description", () => {
		expect(parseCategoryTag("#VFX", KNOWN)).toEqual({ categoryName: "VFX", description: "" });
	});

	it("accepts the description right after the tag of a known category, without the blank line", () => {
		expect(parseCategoryTag("#VFX\nFix the sky", KNOWN)).toEqual({
			categoryName: "VFX",
			description: "Fix the sky",
		});
	});

	it("keeps later lines and blank lines of the description", () => {
		expect(parseCategoryTag("#VFX\n\nline 1\n\nline 2\n", KNOWN)).toEqual({
			categoryName: "VFX",
			description: "line 1\n\nline 2\n",
		});
	});

	it("handles CRLF line endings", () => {
		expect(parseCategoryTag("#VFX\r\n\r\ntext", KNOWN)).toEqual({
			categoryName: "VFX",
			description: "text",
		});
	});

	it.each([
		["", "an empty description"],
		["Fix the sky", "no tag"],
		["#", "a lone '#'"],
		["Fix #VFX", "a '#' later in the line"],
		["\n#VFX", "a tag on the second line"],
	])("returns no category for %j (%s) and leaves the description as is", (description) => {
		expect(parseCategoryTag(description, KNOWN)).toEqual({ categoryName: null, description });
	});

	it("matches known categories without case", () => {
		expect(parseCategoryTag("#vfx\nFix", KNOWN).categoryName).toBe("vfx");
	});

	it("reads an unknown category only with the blank line after it", () => {
		expect(parseCategoryTag("#Sound\n\nhum", KNOWN)).toEqual({
			categoryName: "Sound",
			description: "hum",
		});
		expect(parseCategoryTag("#2 check again\nnow", KNOWN).categoryName).toBeNull();
		expect(parseCategoryTag("#2 check again", KNOWN).categoryName).toBeNull();
	});

	it("returns no category for a '#' followed only by whitespace", () => {
		expect(parseCategoryTag("#  \n\ntext", KNOWN).categoryName).toBeNull();
	});
});

describe("withCategoryTag", () => {
	it("puts the tag and a blank line before the description", () => {
		expect(withCategoryTag("VFX", "Fix the sky")).toBe("#VFX\n\nFix the sky");
	});

	it("writes only the tag without a description", () => {
		expect(withCategoryTag("VFX", null)).toBe("#VFX");
		expect(withCategoryTag("VFX", "")).toBe("#VFX");
	});

	it.each(["Fix the sky", "multi\nline\n\ntext", "#not a tag, just text"])(
		"round-trips %j through parseCategoryTag",
		(description) => {
			expect(parseCategoryTag(withCategoryTag("Color Grade", description), KNOWN)).toEqual({
				categoryName: "Color Grade",
				description,
			});
		},
	);
});

describe("parseMarkerTags / withMarkerTags", () => {
	it("reads #Done alone, after a category, and in any case", () => {
		expect(parseMarkerTags("#Done\n\nFix", KNOWN)).toEqual({
			categoryName: null,
			description: "Fix",
			resolved: true,
		});
		expect(parseMarkerTags("#VFX #done\n\nFix", KNOWN)).toEqual({
			categoryName: "VFX",
			description: "Fix",
			resolved: true,
		});
		expect(parseMarkerTags("#Color Grade #Done", KNOWN)).toEqual({
			categoryName: "Color Grade",
			description: "",
			resolved: true,
		});
	});

	it("leaves markers without the tag open, and #Done elsewhere is just text", () => {
		expect(parseMarkerTags("#VFX\n\nFix", KNOWN)).toMatchObject({ resolved: false });
		expect(parseMarkerTags("Fix it #Done", KNOWN)).toMatchObject({
			resolved: false,
			description: "Fix it #Done",
		});
	});

	it("never reads Done as a category, PostPin doesn't allow the name", () => {
		expect(parseMarkerTags("#Done #Done\n\nFix", KNOWN)).toEqual({
			categoryName: null,
			description: "Fix",
			resolved: true,
		});
		expect(parseMarkerTags("#done #Done", ["Done"])).toEqual({
			categoryName: null,
			description: "",
			resolved: true,
		});
	});

	it("writes what it reads back", () => {
		for (const [category, resolved, description] of [
			["VFX", true, "Fix"],
			[null, true, "Fix"],
			[null, true, null],
			["VFX", false, null],
			[null, false, "Fix"],
		] as const) {
			const text = withMarkerTags(category, resolved, description);
			expect(parseMarkerTags(text, KNOWN)).toEqual({
				categoryName: category,
				description: description ?? "",
				resolved,
			});
		}
	});
});
