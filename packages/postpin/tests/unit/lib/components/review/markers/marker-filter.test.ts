import { afterEach, describe, expect, it, vi } from "vitest";
import { stubLocalStorage } from "../../../../../helpers/local-storage.ts";

/** markerFilter is a singleton that loads on import, so import fresh per test */
async function load() {
	vi.resetModules();
	return (await import("#lib/components/review/markers/marker-filter.svelte.ts")).markerFilter;
}

afterEach(() => {
	vi.unstubAllGlobals();
});

const known = [{ id: "a" }, { id: "b" }, { id: "c" }];

describe("markerFilter", () => {
	it("starts empty and lets everything through", async () => {
		stubLocalStorage();
		const f = await load();
		expect(f.categoryIds("p1", known)).toEqual([]);
		const markers = [{ categoryId: "a" }, { categoryId: "b" }];
		expect(f.apply(markers, [])).toBe(markers);
	});

	it("toggle adds and removes, apply filters, state persists per project", async () => {
		const data = stubLocalStorage();
		const f = await load();
		f.toggle("p1", "a");
		f.toggle("p1", "b");
		expect(f.isActive("p1", "a")).toBe(true);
		const ids = f.categoryIds("p1", known);
		expect(f.apply([{ categoryId: "a" }, { categoryId: "c" }], ids)).toEqual([{ categoryId: "a" }]);
		f.toggle("p1", "a");
		expect(f.categoryIds("p1", known)).toEqual(["b"]);
		expect(JSON.parse(data.get("CategoryFilterByProject")!)).toEqual({ p1: ["b"] });
		expect((await load()).categoryIds("p1", known)).toEqual(["b"]);
	});

	it("keeps each project's filter to itself", async () => {
		stubLocalStorage();
		const f = await load();
		f.toggle("p1", "a");
		expect(f.categoryIds("p2", known)).toEqual([]);
		expect(f.isActive("p2", "a")).toBe(false);
		f.toggle("p2", "b");
		f.clear("p1");
		expect(f.categoryIds("p1", known)).toEqual([]);
		expect(f.categoryIds("p2", known)).toEqual(["b"]);
	});

	it("ignores ids the project doesn't know, like a deleted category", async () => {
		stubLocalStorage();
		const f = await load();
		f.toggle("p1", "gone");
		f.toggle("p1", "b");
		expect(f.categoryIds("p1", known)).toEqual(["b"]);
		f.toggle("p1", "b");
		// Only the unknown id left: nothing is filtered, rather than everything hidden
		expect(f.categoryIds("p1", known)).toEqual([]);
	});

	it("follows the order of the project's categories", async () => {
		stubLocalStorage();
		const f = await load();
		f.toggle("p1", "c");
		f.toggle("p1", "a");
		expect(f.categoryIds("p1", known)).toEqual(["a", "c"]);
	});

	it("filters no categories without a project (share link)", async () => {
		stubLocalStorage();
		const f = await load();
		f.toggle("p1", "a");
		expect(f.categoryIds(undefined, known)).toEqual([]);
	});

	it("hides closed markers until shown, and remembers that", async () => {
		const data = stubLocalStorage();
		const f = await load();
		const open = { categoryId: "a", resolvedAt: null };
		const closed = { categoryId: "a", resolvedAt: new Date() };
		expect(f.showResolved).toBe(false);
		expect(f.apply([open, closed], [])).toEqual([open]);
		f.toggleResolved();
		expect(f.apply([open, closed], [])).toEqual([open, closed]);
		expect(data.get("ShowClosedMarkers")).toBe("true");
		expect((await load()).showResolved).toBe(true);
	});

	it("shared only applies to the team, not on a share link", async () => {
		stubLocalStorage();
		const f = await load();
		const shared = { categoryId: "a", shared: true };
		const own = { categoryId: "a", shared: false };
		f.toggleSharedOnly();
		expect(f.apply([shared, own], [])).toEqual([shared]);
		expect(f.apply([shared, own], [], false)).toEqual([shared, own]);
	});

	it("clear drops the project from storage and the old global list", async () => {
		const data = stubLocalStorage();
		data.set("CategoryFilter", JSON.stringify(["a"]));
		const f = await load();
		f.toggle("p1", "a");
		f.clear("p1");
		expect(f.categoryIds("p1", known)).toEqual([]);
		expect(data.get("CategoryFilterByProject")).toBe("{}");
		expect(data.has("CategoryFilter")).toBe(false);
	});

	it("ignores the old global list, which filtered every project", async () => {
		const data = stubLocalStorage();
		data.set("CategoryFilter", JSON.stringify(["a"]));
		expect((await load()).categoryIds("p1", known)).toEqual([]);
	});

	it("loads stored lists, dropping non-strings and malformed entries", async () => {
		const data = stubLocalStorage();
		data.set(
			"CategoryFilterByProject",
			JSON.stringify({ p1: ["a", 1, null, "b"], p2: "a", p3: [] }),
		);
		const f = await load();
		expect(f.categoryIds("p1", known)).toEqual(["a", "b"]);
		expect(f.categoryIds("p2", known)).toEqual([]);
	});

	it("starts empty on unreadable storage", async () => {
		const data = stubLocalStorage();
		data.set("CategoryFilterByProject", "not json");
		expect((await load()).categoryIds("p1", known)).toEqual([]);
		data.set("CategoryFilterByProject", JSON.stringify(["a"]));
		expect((await load()).categoryIds("p1", known)).toEqual([]);
	});

	it("works without localStorage (SSR)", async () => {
		vi.stubGlobal("localStorage", undefined);
		expect((await load()).categoryIds("p1", known)).toEqual([]);
	});

	it("does not throw when storage is blocked", async () => {
		stubLocalStorage({ blocked: true });
		const f = await load();
		expect(() => f.toggle("p1", "a")).not.toThrow();
		expect(f.categoryIds("p1", known)).toEqual(["a"]);
	});
});
