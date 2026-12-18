import { describe, expect, it } from "vitest";
import {
	filterMarkers,
	initials,
	markerAuthorName,
	markerDateFormat,
	markerTitle,
	ownMarkerAt,
	searchMarkers,
	selectRange,
	sortMarkers,
} from "#lib/components/review/markers/marker-list.ts";

const m = (
	id: string,
	o: Partial<{
		frame: number;
		createdAt: string;
		updatedAt: string;
		author: { name: string } | null;
	}> = {},
) => ({
	id,
	frame: 0,
	createdAt: "2026-01-01T00:00:00Z",
	updatedAt: "2026-01-01T00:00:00Z",
	author: null,
	...o,
});

describe("sortMarkers", () => {
	const list = [
		m("a", {
			frame: 30,
			createdAt: "2026-01-02",
			updatedAt: "2026-01-05",
			author: { name: "Zoe" },
		}),
		m("b", {
			frame: 10,
			createdAt: "2026-01-03",
			updatedAt: "2026-01-04",
			author: { name: "Ann" },
		}),
		m("c", { frame: 20, createdAt: "2026-01-01", updatedAt: "2026-01-06", author: null }),
	];
	const ids = (l: { id: string }[]) => l.map((x) => x.id);

	it.each([
		["timecode", "asc", ["b", "c", "a"]],
		["timecode", "desc", ["a", "c", "b"]],
		["createdAt", "asc", ["c", "a", "b"]],
		["updatedAt", "desc", ["c", "a", "b"]],
		// "c" has no author (a deleted user): last either way round
		["user", "asc", ["b", "a", "c"]],
		["user", "desc", ["a", "b", "c"]],
	] as const)("%s %s", (field, dir, expected) => {
		expect(ids(sortMarkers(list, field, dir))).toEqual(expected);
	});

	it("sorts guest markers by the guest's name", () => {
		const mixed = [
			{ ...m("member", { author: { name: "Mia" } }), guest: null },
			{ ...m("guest"), guest: { name: "Fritz" } },
			{ ...m("other", { author: { name: "Zoe" } }), guest: null },
		];
		expect(ids(sortMarkers(mixed, "user", "asc"))).toEqual(["guest", "member", "other"]);
	});

	it("accepts Date objects as well as strings", () => {
		const dated = [m("x", { frame: 0 }), { ...m("y"), updatedAt: new Date("2027-01-01") }];
		expect(ids(sortMarkers(dated as never[], "updatedAt", "desc"))).toEqual(["y", "x"]);
	});

	it("does not mutate the input", () => {
		const copy = [...list];
		sortMarkers(list, "timecode", "asc");
		expect(list).toEqual(copy);
	});

	// Five markers listed out of timeline order, to see the timecode break ties
	const rich = (
		id: string,
		frame: number,
		o: Partial<{
			name: string;
			description: string | null;
			category: { name: string };
			responses: unknown[];
			resolvedAt: string | null;
		}>,
	) => ({
		...m(id, { frame }),
		name: "",
		description: null,
		category: { name: "Color" },
		responses: [],
		resolvedAt: null,
		...o,
	});
	const table = [
		rich("e", 50, { name: "intro 10", category: { name: "sound" }, resolvedAt: "2026-02-03" }),
		rich("d", 40, { description: "\n  Audio pops\nmore", responses: [1, 2] }),
		rich("c", 30, { name: "Intro 9", category: { name: "Sound" }, responses: [1] }),
		rich("b", 20, { resolvedAt: "2026-02-01", responses: [1, 2] }),
		rich("a", 10, { name: "  ", resolvedAt: "2026-02-02" }),
	];

	it.each([
		// The name, else the description's first line; numbers in order; untitled last both ways
		["title", "asc", ["d", "c", "e", "a", "b"]],
		["title", "desc", ["e", "c", "d", "a", "b"]],
		// Case doesn't split a category; inside one, timeline order
		["category", "asc", ["a", "b", "d", "c", "e"]],
		["category", "desc", ["c", "e", "a", "b", "d"]],
		["responses", "desc", ["b", "d", "c", "a", "e"]],
		["responses", "asc", ["a", "e", "c", "b", "d"]],
		// Open markers last both ways, in timeline order
		["resolvedAt", "asc", ["b", "a", "e", "c", "d"]],
		["resolvedAt", "desc", ["e", "a", "b", "c", "d"]],
	] as const)("%s %s, ties in timeline order", (field, dir, expected) => {
		expect(ids(sortMarkers(table, field, dir))).toEqual(expected);
	});
});

describe("markerTitle", () => {
	it("is the name, else the description's first line, else empty", () => {
		expect(markerTitle({ name: " Fix color ", description: "x" })).toBe("Fix color");
		expect(markerTitle({ name: "", description: "\n  Too dark \nmore" })).toBe("Too dark");
		expect(markerTitle({ name: null, description: null })).toBe("");
	});
});

describe("searchMarkers", () => {
	const markers = [
		{ id: "1", name: "Color too warm", description: null, responses: [] },
		{ id: "2", name: "Cut", description: "Shorten the INTRO", responses: [] },
		{ id: "3", name: "Audio", description: "", responses: [{ content: "Fixed in v2" }] },
	];
	const ids = (q: string) => searchMarkers(markers, q).map((x) => x.id);

	it("finds in name, description and responses, ignoring case and outer spaces", () => {
		expect(ids("warm")).toEqual(["1"]);
		expect(ids("  intro ")).toEqual(["2"]);
		expect(ids("V2")).toEqual(["3"]);
	});

	it("finds the author, a guest's name and the creation date as the list shows it", () => {
		const created = new Date("2026-11-14T10:00:00Z");
		const people = [
			{ id: "m", name: "", responses: [], author: { name: "Mia Muster" }, guest: null },
			{ id: "g", name: "", responses: [], author: null, guest: { name: "Fritz" } },
			{ id: "d", name: "", responses: [], createdAt: created },
		];
		const found = (q: string) => searchMarkers(people, q).map((x) => x.id);
		expect(found("muster")).toEqual(["m"]);
		expect(found("fritz")).toEqual(["g"]);
		expect(found(markerDateFormat.format(created))).toEqual(["d"]);
	});

	it("an empty query matches everything", () => {
		expect(ids("")).toEqual(["1", "2", "3"]);
		expect(ids("   ")).toEqual(["1", "2", "3"]);
	});

	it("no match → empty", () => {
		expect(ids("nothing")).toEqual([]);
	});
});

describe("filterMarkers", () => {
	const markers = [
		{ id: "1", categoryId: "a", name: "Color too warm", description: null, responses: [] },
		{ id: "2", categoryId: "b", name: "Too warm here as well", description: null, responses: [] },
		{ id: "3", categoryId: "a", name: "Cut", description: "Shorten", responses: [] },
		{
			id: "4",
			categoryId: "c",
			name: "Audio",
			description: null,
			responses: [{ content: "warm" }],
		},
	];
	const ids = (categoryIds: string[], q: string) =>
		filterMarkers(markers, categoryIds, q).map((x) => x.id);

	it("applies category filter AND search together", () => {
		expect(ids(["a"], "warm")).toEqual(["1"]);
		expect(ids(["a", "c"], "warm")).toEqual(["1", "4"]);
	});

	it("a search match in another category does not show up (regression)", () => {
		expect(ids(["b"], "cut")).toEqual([]);
	});

	it("no category selected → searches all categories", () => {
		expect(ids([], "warm")).toEqual(["1", "2", "4"]);
	});

	it("empty search → only the category filter", () => {
		expect(ids(["a"], "")).toEqual(["1", "3"]);
		expect(ids(["a"], "   ")).toEqual(["1", "3"]);
	});

	it("both empty → everything, in the original order", () => {
		expect(ids([], "")).toEqual(["1", "2", "3", "4"]);
	});

	it("leaves the input untouched", () => {
		const copy = structuredClone(markers);
		filterMarkers(markers, ["a"], "warm");
		expect(markers).toEqual(copy);
	});
});

describe("selectRange", () => {
	const order = ["a", "b", "c", "d", "e"];

	it("selects from anchor to target, in both directions", () => {
		expect(selectRange(order, "b", "d")).toEqual({ selected: ["b", "c", "d"], anchor: "b" });
		expect(selectRange(order, "d", "b")).toEqual({ selected: ["b", "c", "d"], anchor: "d" });
		expect(selectRange(order, "c", "c")).toEqual({ selected: ["c"], anchor: "c" });
	});

	it("without an anchor, selects only the target and anchors there", () => {
		expect(selectRange(order, null, "c")).toEqual({ selected: ["c"], anchor: "c" });
	});

	it("an anchor that is no longer visible (e.g. filtered out) resets", () => {
		expect(selectRange(order, "gone", "c")).toEqual({ selected: ["c"], anchor: "c" });
	});
});

describe("ownMarkerAt", () => {
	const marker = (id: string, frame: number, duration: number, isOwn: boolean) => ({
		id,
		frame,
		duration,
		isOwn,
	});

	it("is the user's own marker with exactly that range", () => {
		const markers = [marker("a", 10, 0, true), marker("b", 10, 5, true)];
		expect(ownMarkerAt(markers, { frame: 10, duration: 5 })?.id).toBe("b");
		expect(ownMarkerAt(markers, { frame: 10, duration: 0 })?.id).toBe("a");
	});

	it("ignores someone else's marker there: the user adds their own", () => {
		expect(ownMarkerAt([marker("a", 10, 0, false)], { frame: 10, duration: 0 })).toBeUndefined();
	});

	it("is none on a frame without a marker", () => {
		expect(ownMarkerAt([marker("a", 10, 0, true)], { frame: 11, duration: 0 })).toBeUndefined();
	});
});

describe("initials", () => {
	it("takes the first letters of the first two names, or two of a single one", () => {
		expect(initials("Laurenz Jänsch")).toBe("LJ");
		expect(initials("  anna  maria  berg ")).toBe("AM");
		expect(initials("Laurenz")).toBe("LA");
	});
});

describe("markerAuthorName", () => {
	it("prefers the guest's name, then the author's", () => {
		expect(markerAuthorName({ guest: { name: "Gast" }, author: { name: "A" } })).toBe("Gast");
		expect(markerAuthorName({ author: { name: "A" } })).toBe("A");
		expect(markerAuthorName({ author: null })).toBe("Deleted User");
	});
});
