import { describe, expect, it } from "vitest";
import type { MarkerSetEntry } from "../../src/history";
import { historyDays, historyDetails, historyRows } from "../../src/ui/markerHistory";

const added = { added: 2, updated: 0, removed: 0 };
const removed = { added: 0, updated: 0, removed: 1 };

function entry(overrides: Partial<MarkerSetEntry> = {}): MarkerSetEntry {
	return {
		id: "latest",
		createdAt: new Date(2026, 0, 1, 0, 2).toISOString(),
		createdBy: { id: "1", name: "Alex Morgan" },
		timelineId: "timeline",
		nleTimelineId: "nle",
		nleTimelineName: "Reel 1",
		exportId: "export",
		exportName: "Reel 1 v3",
		hostName: "Resolve",
		action: "CLEAR",
		summary: { nle: removed },
		...overrides,
	};
}

describe("marker history", () => {
	it("groups local days across midnight and New Year, newest first", () => {
		const now = new Date(2026, 0, 1, 0, 5);
		const older = new Date(2025, 11, 30, 22);
		const days = historyDays(
			[
				entry(),
				entry({ id: "second", createdAt: new Date(2026, 0, 1, 0, 1).toISOString() }),
				entry({ id: "third", createdAt: new Date(2025, 11, 31, 23, 59).toISOString() }),
				entry({ id: "fourth", createdAt: older.toISOString() }),
			],
			[],
			now,
		);
		expect(days.map((d) => d.label)).toEqual([
			"Today",
			"Yesterday",
			older.toLocaleDateString(undefined, { dateStyle: "medium" }),
		]);
		expect(days.map((d) => d.entries.map((row) => row.id))).toEqual([
			["latest", "second"],
			["third"],
			["fourth"],
		]);
	});

	it("places uploads between marker actions, including days with uploads alone", () => {
		const now = new Date(2026, 0, 1, 16);
		const upload = {
			id: "export",
			name: "Reel 1 v3",
			createdAt: new Date(2026, 0, 1, 12).toISOString(),
			url: "/exports/export",
		};
		const days = historyDays(
			[
				entry({ id: "early", createdAt: new Date(2026, 0, 1, 9).toISOString() }),
				entry({ id: "late", createdAt: new Date(2026, 0, 1, 14).toISOString() }),
			],
			[{ ...upload, id: "previous", createdAt: new Date(2025, 11, 31, 9).toISOString() }, upload],
			now,
		);
		expect(days.map((d) => [d.label, ...d.entries.map((row) => row.id)])).toEqual([
			["Today", "late", "export", "early"],
			["Yesterday", "previous"],
		]);
		const event = days[0]?.entries[1];
		expect(event).toMatchObject({ kind: "UPLOAD", title: "Reel 1 v3", url: "/exports/export" });
		expect(event).not.toHaveProperty("set");
		expect(event).not.toHaveProperty("counts");
	});

	it("names both endpoints of each sync using the program stored in that entry", () => {
		const days = historyDays([
			entry({ action: "PUSH", hostName: "Resolve", summary: { postpin: added } }),
			entry({ action: "PULL", hostName: "Premiere Pro", summary: { nle: added } }),
		]);
		expect(days[0]?.entries).toMatchObject([
			{ kind: "PUSH", direction: "Sync from DaVinci Resolve to PostPin" },
			{ kind: "PULL", direction: "Sync from PostPin to Premiere Pro" },
		]);
	});

	it("labels a two-way apply and lists the actual changes on each side", () => {
		const set = entry({
			action: "PUSH",
			summary: { nle: added, postpin: { ...removed, updated: 3 } },
		});
		expect(historyDays([set])[0]?.entries[0]).toMatchObject({
			kind: "BOTH",
			direction: "Two-way sync between DaVinci Resolve and PostPin",
			title: "Synced both ways",
		});
		expect(historyDetails(set)).toMatchObject({
			target: "DaVinci Resolve and PostPin",
			nle: "2 new",
			postpin: "3 changed · 1 deleted",
			unavailable: null,
		});
	});

	it("keeps a clear restorable without an export, author or export name", () => {
		const set = entry({ exportId: null, exportName: null, createdBy: null });
		expect(historyDays([set])[0]?.entries[0]).toMatchObject({
			title: "Cleared all markers",
			counts: [{ kind: "removed", count: 1 }],
		});
		expect(historyDetails(set)).toMatchObject({
			target: "DaVinci Resolve",
			unavailable: null,
		});
	});

	it("explains unavailable restores when an export is gone or nothing changed", () => {
		const set = entry({ action: "PUSH", exportId: null, summary: { postpin: added } });
		expect(historyDetails(set).unavailable).toMatch(/export/);
		expect(
			historyDetails(entry({ action: "RESTORE", summary: { nle: { ...added, added: 0 } } }))
				.unavailable,
		).toBe("No markers changed.");
	});

	it("uses only the side actually restored for a restore entry", () => {
		const set = entry({
			action: "RESTORE",
			summary: { nle: { ...added, added: 0 }, postpin: added },
		});
		expect(historyDetails(set)).toMatchObject({ target: "PostPin", nle: "", postpin: "2 new" });
		expect(historyDays([set])[0]?.entries[0]?.title).toBe("Restored a backup");
	});
});

describe("individual changes", () => {
	const note = {
		nleId: "n1",
		title: "Before",
		frame: 100,
		color: "Red",
		description: "Text",
		customData: "private",
	};
	const after = { title: "After", frame: 105, color: "Red", description: "Revised" };
	it("only reconstructs known clears for older backups", () => {
		const detail = { ...entry(), nleMarkers: { format: 1, markers: [note] }, postpinMarkers: null };
		const clear = historyRows(detail);
		expect(clear.rows).toMatchObject([{ kind: "removed", marker: { title: "Before" } }]);
		expect(clear.rows[0]?.marker).not.toHaveProperty("customData");
		expect(historyRows({ ...detail, action: "PULL" })).toEqual({ rows: [], missing: ["nle"] });
	});
	it("pairs updates with their original content, combines sides, and orders changes by frame", () => {
		const detail = {
			...entry({
				action: "PUSH",
				summary: { nle: { ...added, added: 1, updated: 1 }, postpin: added },
			}),
			nleMarkers: {
				format: 1,
				markers: [note],
				changes: { added: [{ ...after, frame: 150 }], updated: [{ index: 0, after }], removed: [] },
			},
			postpinMarkers: {
				format: 1,
				markers: [],
				changes: {
					added: [
						{ ...after, frame: 110 },
						{ ...after, frame: 95 },
					],
					updated: [],
					removed: [],
				},
			},
		};
		expect(historyDays([detail])[0]?.entries[0]).toMatchObject({
			counts: [
				{ kind: "added", count: 3 },
				{ kind: "updated", count: 1 },
			],
		});
		const result = historyRows(detail);
		expect(result.rows.map((row) => row.marker.frame)).toEqual([95, 105, 110, 150]);
		expect(result.rows[1]).toMatchObject({
			kind: "updated",
			previous: { title: "Before" },
			marker: { title: "After" },
		});
		expect(result.missing).toEqual([]);
	});
});
