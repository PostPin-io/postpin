import { describe, expect, it } from "vitest";
import { reviewShortcutGroups } from "#lib/components/review/shortcuts/shortcut-list.ts";

const labels = (share: boolean, apple = true) =>
	reviewShortcutGroups({ share, apple }).flatMap((group) => group.shortcuts.map((s) => s.label));

describe("reviewShortcutGroups", () => {
	it("guests paste within their link's export, the team also on other exports", () => {
		expect(labels(false)).toContain("Paste markers at the playhead, also on another export");
		expect(labels(true)).toContain("Paste markers at the playhead");
		expect(labels(true)).toContain("Undo a marker change");
	});

	it("redo is ⌘⇧Z on Apple keyboards, Ctrl+Shift+Z or Ctrl+Y elsewhere", () => {
		const redo = (apple: boolean) =>
			reviewShortcutGroups({ share: false, apple })
				.flatMap((group) => group.shortcuts)
				.find((s) => s.label === "Redo a marker change")!.keys;
		expect(redo(true)).toEqual([["⌘", "⇧", "Z"]]);
		expect(redo(false)).toEqual([
			["Ctrl", "⇧", "Z"],
			["Ctrl", "Y"],
		]);
	});

	it("labels the command key for the platform", () => {
		const selectAll = (apple: boolean) =>
			reviewShortcutGroups({ share: false, apple })
				.flatMap((group) => group.shortcuts)
				.find((s) => s.label === "Select all markers")!.keys;
		expect(selectAll(true)).toEqual([["⌘", "A"]]);
		expect(selectAll(false)).toEqual([["Ctrl", "A"]]);
	});

	it("lists only what the user does with markers: a viewer reads, a link without markers has none", () => {
		const of = (markers: "edit" | "read" | "none") =>
			reviewShortcutGroups({ share: false, apple: true, markers }).flatMap((group) =>
				group.shortcuts.map((s) => s.label),
			);
		expect(of("edit")).toContain("New marker");
		expect(of("read")).not.toContain("New marker");
		expect(of("read")).not.toContain("Set in / out point for the next marker");
		expect(of("read")).not.toContain("Delete selected markers");
		expect(of("read")).not.toContain("Paste markers at the playhead, also on another export");
		expect(of("read")).toContain("Copy selected markers");
		expect(of("read")).toContain("Previous / next marker");
		expect(of("none")).not.toContain("Copy selected markers");
		expect(of("none")).not.toContain("Previous / next marker");
		expect(of("none")).toContain("Play / pause");
	});
});
