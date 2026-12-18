import { beforeEach, describe, expect, it, vi } from "vitest";
import { RESOLVE_CAPABILITIES, fakeNle } from "./fakes.ts";
import type { Capabilities, NewCategory, NleMarker, PaletteColor } from "../src/bridge.ts";

const api = vi.hoisted(() => ({
	getMarkers: vi.fn(),
	getDeletedMarkers: vi.fn(),
	getMarkerOrigin: vi.fn(),
	getCategories: vi.fn(),
	createCategory: vi.fn(),
	syncMarkers: vi.fn(),
	linkMarkers: vi.fn(),
	createMarkerSet: vi.fn(),
	recordNleChanges: vi.fn(),
}));
vi.mock("@postpin-io/api-client-ts", () => api);

import {
	applyPull,
	applyPush,
	clearMarkers,
	frameOffset,
	inScope,
	planPull,
	planPush,
	previewPull,
	previewCategories,
	previewPush,
	selectionFor,
	type SyncMode,
	type SyncScope,
	type SyncPreview,
} from "../src/sync.ts";
import { syncHash } from "../src/syncHash.ts";
import type { Client } from "@postpin-io/api-client-ts/client";

type Category = { id: string; name: string; color: string };
type ServerMarker = {
	id: string;
	nleId: string | null;
	nleTimelineId: string | null;
	syncHash: string | null;
	name: string;
	description: string | null;
	frame: number;
	duration: number;
	categoryId: string;
	resolvedAt?: string | null;
};
type Deleted = {
	markerId: string;
	exportId: string;
	nleId: string | null;
	nleTimelineId: string | null;
	syncHash: string | null;
};

const client = {} as Client;
const ids = { projectId: "p1", timelineId: "t1", exportId: "e1" };
// fakeNle's timeline
const NLE_TIMELINE = "nle-timeline";

let categories: Category[];
let serverMarkers: ServerMarker[];
let deleted: Deleted[];

const nleMarker = (overrides: Partial<NleMarker>): NleMarker => ({
	nleId: "n1",
	title: "Marker",
	description: "",
	frame: 100,
	duration: 0,
	color: "Blue",
	customData: null,
	...overrides,
});

const serverMarker = (overrides: Partial<ServerMarker>): ServerMarker => ({
	id: "m1",
	nleId: null,
	nleTimelineId: null,
	syncHash: null,
	name: "Marker",
	description: null,
	frame: 100,
	duration: 0,
	categoryId: "c-blue",
	...overrides,
});

/** A server marker synced with the NLE marker n1 in its current state */
const synced = (overrides: Partial<ServerMarker> = {}) => {
	const marker = serverMarker({ nleId: "n1", nleTimelineId: NLE_TIMELINE, ...overrides });
	return { ...marker, syncHash: hashOf(marker), ...overrides };
};

function hashOf(m: ServerMarker) {
	return syncHash({
		name: m.name,
		description: m.description,
		frame: m.frame,
		duration: m.duration,
		categoryName: categories.find((c) => c.id === m.categoryId)!.name,
		resolved: !!m.resolvedAt,
	});
}

const pushBody = () => api.syncMarkers.mock.calls[0]![0].body;
const linkBody = () => api.linkMarkers.mock.calls[0]![0].body;

beforeEach(() => {
	categories = [
		{ id: "c-vfx", name: "VFX", color: "#FF0000" },
		{ id: "c-blue", name: "Resolve Blue", color: "#0000FF" },
	];
	serverMarkers = [];
	deleted = [];
	let nextCategory = 1;
	for (const fn of Object.values(api)) fn.mockReset();
	api.recordNleChanges.mockResolvedValue({ data: undefined });
	// a fresh copy each call, like a real response
	api.getCategories.mockImplementation(async () => ({ data: categories.map((c) => ({ ...c })) }));
	api.createCategory.mockImplementation(async ({ body }) => {
		const category = { id: `c-new-${nextCategory++}`, ...body };
		categories.push(category);
		return { data: category };
	});
	api.getMarkers.mockImplementation(async () => ({ data: serverMarkers }));
	api.getDeletedMarkers.mockImplementation(async () => ({ data: deleted }));
	api.getMarkerOrigin.mockResolvedValue({ data: { startFrameIndex: 0, webUpload: false } });
	api.syncMarkers.mockImplementation(async ({ body }) => ({
		data: {
			markerSetId: "set-push",
			markers: body.upserts.map((_: unknown, i: number) => ({ id: `x${i}`, nleId: null })),
		},
	}));
	api.linkMarkers.mockResolvedValue({ data: undefined });
	api.createMarkerSet.mockResolvedValue({ data: { id: "set-1" } });
});

/** The preview's keys for the mode, with the deletions too when asked (an old shortcut) */
function pick(preview: SyncPreview, mode: SyncMode, withDeletions = false) {
	const selected = selectionFor(preview, mode);
	if (withDeletions) for (const row of preview.removals) selected.add(row.key);
	return selected;
}

async function push(nle: ReturnType<typeof fakeNle>, deleteInPostPin = false) {
	const context = { nle, client, ...ids };
	const plan = await planPush(context);
	const selected = pick(previewPush(plan), "add", deleteInPostPin);
	return { plan, report: await applyPush(context, plan, { selected }) };
}

async function pull(nle: ReturnType<typeof fakeNle>, removeFromNle = false) {
	const context = { nle, client, ...ids };
	const plan = await planPull(context);
	const selected = pick(previewPull(plan), "add", removeFromNle);
	return { plan, report: await applyPull(context, plan, { selected }) };
}

describe("push", () => {
	it("creates new markers in their tag's category, with the NLE timeline and a backup", async () => {
		const nle = fakeNle(RESOLVE_CAPABILITIES, [
			nleMarker({ nleId: "n1", description: "#VFX\n\nFix the sky" }),
		]);
		const { report } = await push(nle);

		const body = pushBody();
		expect(body.nleTimelineId).toBe(NLE_TIMELINE);
		expect(body.hostName).toBe("Resolve");
		expect(body.nleMarkers).toHaveLength(1);
		expect(body.upserts).toEqual([
			expect.objectContaining({
				nleId: "n1",
				name: "Marker",
				description: "Fix the sky",
				categoryId: "c-vfx",
				syncHash: expect.any(String),
			}),
		]);
		expect(body.upserts[0]).not.toHaveProperty("id");
		expect(body.summary).toEqual({ postpin: { added: 1, updated: 0, removed: 0 } });
		expect(report.markerSetId).toBe("set-push");
	});

	it("matches tags to categories without case and creates a missing category once", async () => {
		const nle = fakeNle(RESOLVE_CAPABILITIES, [
			nleMarker({ nleId: "n1", description: "#vfx\nsky" }),
			nleMarker({ nleId: "n2", description: "#Sound\n\nhum" }),
			nleMarker({ nleId: "n3", description: "#sound\n\nbuzz" }),
		]);
		await push(nle);
		expect(api.createCategory).toHaveBeenCalledTimes(1);
		expect(pushBody().upserts.map((u: { categoryId: string }) => u.categoryId)).toEqual([
			"c-vfx",
			"c-new-1",
			"c-new-1",
		]);
	});

	it("keeps a '#' first line as description when it's no tag", async () => {
		const nle = fakeNle(RESOLVE_CAPABILITIES, [nleMarker({ description: "#2 check again\nnow" })]);
		await push(nle);
		expect(pushBody().upserts[0]).toMatchObject({
			description: "#2 check again\nnow",
			categoryId: "c-blue",
		});
	});

	it("does nothing for markers unchanged since the last sync", async () => {
		serverMarkers = [synced()];
		const nle = fakeNle(RESOLVE_CAPABILITIES, [nleMarker({})]);
		const { report } = await push(nle);
		expect(api.syncMarkers).not.toHaveBeenCalled();
		expect(report.message).toBe("Nothing to sync.");
	});

	it("updates markers changed in the NLE", async () => {
		serverMarkers = [synced()];
		const nle = fakeNle(RESOLVE_CAPABILITIES, [nleMarker({ title: "Renamed" })]);
		const { report } = await push(nle);
		expect(pushBody().upserts).toEqual([expect.objectContaining({ id: "m1", name: "Renamed" })]);
		expect(report.warnings).toEqual([]);
	});

	it("keeps PostPin's version of markers changed only in PostPin", async () => {
		const base = synced();
		serverMarkers = [{ ...base, name: "Changed in the browser" }];
		const nle = fakeNle(RESOLVE_CAPABILITIES, [nleMarker({})]);
		const { plan, report } = await push(nle);
		expect(plan.keptInPostPin).toHaveLength(1);
		expect(api.syncMarkers).not.toHaveBeenCalled();
		expect(report.warnings[0]).toMatch(/kept PostPin's version/);
	});

	it("lets the NLE win when both sides changed a marker, with a warning", async () => {
		const base = synced();
		serverMarkers = [{ ...base, name: "Browser" }];
		const nle = fakeNle(RESOLVE_CAPABILITIES, [nleMarker({ title: "Resolve" })]);
		const { report } = await push(nle);
		expect(pushBody().upserts[0]).toMatchObject({ id: "m1", name: "Resolve" });
		expect(report.warnings[0]).toMatch(/Resolve's version won/);
	});

	it("pairs by the PostPin id in the custom data before the NLE id", async () => {
		serverMarkers = [
			serverMarker({ id: "m1", nleId: "n1" }),
			serverMarker({ id: "m2", nleId: null }),
		];
		const nle = fakeNle(RESOLVE_CAPABILITIES, [
			nleMarker({ nleId: "n1", customData: '{"__postpin":1,"id":"m2"}', title: "New" }),
		]);
		await push(nle);
		expect(pushBody().upserts[0]).toMatchObject({ id: "m2", nleId: "n1" });
	});

	it("asks before deleting markers gone from the NLE, and deletes them only with a yes", async () => {
		serverMarkers = [synced({ id: "gone", nleId: "n-gone" })];
		const nle = fakeNle(RESOLVE_CAPABILITIES, []);

		const kept = await push(nle, false);
		expect(kept.plan.deletedInNle.map((m) => m.id)).toEqual(["gone"]);
		expect(api.syncMarkers).not.toHaveBeenCalled();
		expect(kept.report.warnings[0]).toMatch(/stays in PostPin/);

		const removed = await push(nle, true);
		expect(pushBody().deleteIds).toEqual(["gone"]);
		expect(removed.report.message).toMatch(/1 deleted/);
	});

	it("never offers to delete markers synced with another NLE timeline or never synced", async () => {
		serverMarkers = [
			synced({ id: "other", nleId: "x", nleTimelineId: "other-timeline" }),
			serverMarker({ id: "web" }),
		];
		const { plan } = await push(fakeNle(RESOLVE_CAPABILITIES, []));
		expect(plan.deletedInNle).toEqual([]);
	});

	it("doesn't push back markers deleted in PostPin unless the NLE changed them since", async () => {
		const base = synced();
		deleted = [
			{
				markerId: "m1",
				exportId: "e1",
				nleId: "n1",
				nleTimelineId: NLE_TIMELINE,
				syncHash: base.syncHash,
			},
		];
		const unchanged = await push(fakeNle(RESOLVE_CAPABILITIES, [nleMarker({})]));
		expect(unchanged.plan.deletedInPostPin).toHaveLength(1);
		expect(api.syncMarkers).not.toHaveBeenCalled();

		await push(fakeNle(RESOLVE_CAPABILITIES, [nleMarker({ title: "Edited" })]));
		expect(pushBody().upserts).toEqual([expect.objectContaining({ name: "Edited" })]);
	});

	it("leaves the duration out when the adapter doesn't know it", async () => {
		const nle = fakeNle(RESOLVE_CAPABILITIES, [nleMarker({ duration: undefined })]);
		await push(nle);
		expect(pushBody().upserts[0]).not.toHaveProperty("duration");
	});

	it("refreshes the link of a marker whose NLE id changed", async () => {
		serverMarkers = [synced({ nleId: "old" })];
		const nle = fakeNle(RESOLVE_CAPABILITIES, [
			nleMarker({ nleId: "n1", customData: '{"__postpin":1,"id":"m1"}' }),
		]);
		const { report } = await push(nle);
		expect(pushBody().upserts).toEqual([expect.objectContaining({ id: "m1", nleId: "n1" })]);
		expect(report.message).toBe("Nothing to sync.");
	});
});

describe("pull", () => {
	it("backs up, writes new markers with tag, color and PostPin id, and links them", async () => {
		serverMarkers = [
			serverMarker({ id: "m1", categoryId: "c-vfx", description: "Fix the sky", frame: 50 }),
		];
		const nle = fakeNle();
		const { report } = await pull(nle);

		expect(api.createMarkerSet).toHaveBeenCalledWith(
			expect.objectContaining({
				body: expect.objectContaining({
					action: "PULL",
					exportId: "e1",
					summary: { nle: { added: 1, updated: 0, removed: 0 } },
				}),
			}),
		);
		expect(nle.state.markers).toEqual([
			expect.objectContaining({
				description: "#VFX\n\nFix the sky",
				color: "Red",
				frame: 50,
				customData: '{"__postpin":1,"id":"m1"}',
			}),
		]);
		expect(linkBody()).toEqual({
			nleTimelineId: NLE_TIMELINE,
			links: [{ id: "m1", nleId: "nle-1", syncHash: hashOf(serverMarkers[0]!) }],
			forgetDeleted: [],
		});
		expect(report.message).toBe("Synced to Resolve: 1 new.");
	});

	it("writes no tag for categories named after their host color", async () => {
		serverMarkers = [serverMarker({ categoryId: "c-blue", description: "text" })];
		const nle = fakeNle();
		await pull(nle);
		expect(nle.state.markers[0]).toMatchObject({ description: "text", color: "Blue" });
	});

	it("links the markers that were written when others fail, and reports the failures", async () => {
		serverMarkers = [
			serverMarker({ id: "ok", name: "Ok" }),
			serverMarker({ id: "bad", name: "Bad" }),
		];
		const nle = fakeNle();
		nle.setMarkers.mockResolvedValueOnce([
			{ nleId: "n-ok" },
			{ nleId: null, error: "frame taken" },
		]);
		const { report } = await pull(nle);
		expect(api.recordNleChanges.mock.calls[0]![0].body).toMatchObject({
			added: [{ title: "Ok" }],
			updated: [],
			removed: [],
		});
		expect(linkBody().links).toEqual([{ id: "ok", nleId: "n-ok", syncHash: expect.any(String) }]);
		expect(report.warnings).toEqual([
			"1 marker couldn't be written to Resolve:",
			'"Bad": frame taken',
		]);
		expect(report.message).toBe("Synced to Resolve: 1 new.");
	});

	it("keeps the backup and links if the server cannot record individual changes", async () => {
		serverMarkers = [serverMarker({ id: "m1" })];
		api.recordNleChanges.mockRejectedValueOnce(new Error("network"));
		const { report } = await pull(fakeNle());
		expect(report.markerSetId).toBe("set-1");
		expect(report.warnings.join(" ")).toContain("backup was saved");
		expect(api.linkMarkers).toHaveBeenCalledOnce();
	});

	it("updates markers changed in PostPin and keeps the ones changed only in the NLE", async () => {
		const a = synced({ id: "a", nleId: "na" });
		const b = synced({ id: "b", nleId: "nb" });
		serverMarkers = [{ ...a, name: "Changed in PostPin" }, b];
		const nle = fakeNle(RESOLVE_CAPABILITIES, [
			nleMarker({ nleId: "na" }),
			nleMarker({ nleId: "nb", title: "Changed in Resolve" }),
		]);
		const { plan } = await pull(nle);
		expect(api.recordNleChanges.mock.calls[0]![0].body).toMatchObject({
			added: [],
			updated: [{ index: 0, after: { title: "Changed in PostPin" } }],
			removed: [],
		});
		expect(plan.update.map((u) => u.server.id)).toEqual(["a"]);
		expect(plan.keptInNle.map((k) => k.server.id)).toEqual(["b"]);
		expect(nle.state.markers.map((m) => m.title)).toEqual([
			"Changed in PostPin",
			"Changed in Resolve",
		]);
	});

	it("doesn't add markers deleted in the NLE again, unless PostPin changed them since", async () => {
		const base = synced();
		serverMarkers = [base];
		const unchanged = await pull(fakeNle());
		expect(unchanged.plan.deletedInNle).toHaveLength(1);
		expect(unchanged.plan.add).toEqual([]);

		serverMarkers = [{ ...base, name: "Answered in the browser" }];
		const changed = await pull(fakeNle());
		expect(changed.plan.add).toHaveLength(1);
	});

	it("asks before removing markers deleted in PostPin, and forgets them once removed", async () => {
		deleted = [
			{ markerId: "m1", exportId: "e1", nleId: "n1", nleTimelineId: NLE_TIMELINE, syncHash: null },
		];
		const kept = fakeNle(RESOLVE_CAPABILITIES, [nleMarker({})]);
		const first = await pull(kept, false);
		expect(first.plan.deletedInPostPin).toHaveLength(1);
		expect(kept.removeMarkers).not.toHaveBeenCalled();

		const removed = fakeNle(RESOLVE_CAPABILITIES, [nleMarker({})]);
		await pull(removed, true);
		expect(removed.removeMarkers).toHaveBeenCalledWith(["n1"]);
		expect(removed.state.markers).toEqual([]);
		expect(api.linkMarkers.mock.calls.at(-1)![0].body.forgetDeleted).toEqual(["m1"]);
	});

	it("does nothing without changes", async () => {
		serverMarkers = [synced()];
		const nle = fakeNle(RESOLVE_CAPABILITIES, [nleMarker({})]);
		const { report } = await pull(nle);
		expect(api.createMarkerSet).not.toHaveBeenCalled();
		expect(nle.setMarkers).not.toHaveBeenCalled();
		expect(report.message).toBe("Nothing to sync.");
	});
});

describe("frame offset", () => {
	it("shifts only exports uploaded in the browser, by the difference of the starts", () => {
		expect(frameOffset({ startFrame: 90000 }, { startFrameIndex: 0, webUpload: true })).toBe(90000);
		// a plugin render (e.g. a Pro Tools selection) shares the timeline's frames
		expect(frameOffset({ startFrame: 90000 }, { startFrameIndex: 91000, webUpload: false })).toBe(
			0,
		);
		expect(frameOffset({}, { startFrameIndex: 0, webUpload: true })).toBe(0);
		expect(frameOffset({ startFrame: 90000 }, { startFrameIndex: null, webUpload: true })).toBe(0);
	});

	it("pulls a browser upload's markers onto the timeline's frames and pushes them back", async () => {
		api.getMarkerOrigin.mockResolvedValue({ data: { startFrameIndex: 0, webUpload: true } });
		serverMarkers = [serverMarker({ id: "m1", frame: 138 })];
		const nle = fakeNle();
		nle.getTimelineInfo.mockResolvedValue({
			name: "Cut 3",
			id: NLE_TIMELINE,
			projectId: "nle-project",
			projectName: "Feature",
			startFrame: 90000,
		} as never);
		await pull(nle);
		expect(nle.state.markers[0]).toMatchObject({ frame: 90138 });

		// the NLE's copy is unchanged in PostPin's frames, a moved one goes back without the offset
		serverMarkers = [{ ...serverMarkers[0]!, nleId: "nle-1", nleTimelineId: NLE_TIMELINE }];
		serverMarkers[0]!.syncHash = hashOf(serverMarkers[0]!);
		expect((await push(nle)).report.message).toBe("Nothing to sync.");
		nle.state.markers[0]!.frame = 90200;
		await push(nle);
		expect(pushBody().upserts[0]).toMatchObject({ id: "m1", frame: 200 });
	});
});

describe("previews", () => {
	it("lists what a push adds, changes and would delete in PostPin", async () => {
		serverMarkers = [synced({ id: "m1", nleId: "n1" }), synced({ id: "gone", nleId: "n-gone" })];
		const nle = fakeNle(RESOLVE_CAPABILITIES, [
			nleMarker({ nleId: "n1", title: "Renamed", frame: 120 }),
			nleMarker({ nleId: "n2", title: "New", description: "#VFX\n\nsky" }),
		]);
		const preview = previewPush(await planPush({ nle, client, ...ids }));
		expect(preview.target).toBe("postpin");
		expect(preview.rows).toEqual([
			{
				key: "new:0",
				kind: "add",
				name: "New",
				frame: 100,
				categoryName: "VFX",
				changes: [],
				sides: [{ categoryName: "VFX", resolved: false }],
				takenOut: false,
			},
			{
				key: "changed:0",
				kind: "update",
				name: "Renamed",
				frame: 120,
				categoryName: "Resolve Blue",
				changes: ['Name: "Marker" → "Renamed"', "Moved"],
				sides: [
					{ categoryName: "Resolve Blue", resolved: false },
					{ categoryName: "Resolve Blue", resolved: false },
				],
				takenOut: false,
			},
		]);
		expect(preview.removals.map((r) => [r.kind, r.name])).toEqual([["remove", "Marker"]]);
	});

	it("shows a pull's frames on the NLE timeline", async () => {
		api.getMarkerOrigin.mockResolvedValue({
			data: { startFrameIndex: 0, webUpload: true, frameRate: null },
		});
		deleted = [{ markerId: "x", exportId: "e1", nleId: "n9", nleTimelineId: null, syncHash: null }];
		serverMarkers = [serverMarker({ id: "m1", frame: 138 })];
		const nle = fakeNle(RESOLVE_CAPABILITIES, [nleMarker({ nleId: "n9", frame: 90050 })]);
		nle.getTimelineInfo.mockResolvedValue({
			name: "Cut 3",
			id: NLE_TIMELINE,
			projectId: "nle-project",
			projectName: "Feature",
			startFrame: 90000,
		} as never);
		const preview = previewPull(await planPull({ nle, client, ...ids }));
		expect(preview.target).toBe("nle");
		expect(preview.rows.map((r) => [r.kind, r.frame])).toEqual([["add", 90138]]);
		expect(preview.removals.map((r) => [r.kind, r.frame])).toEqual([["remove", 90050]]);
		expect(preview.notes.at(-1)).toMatch(/shifted/);
	});
});

describe("modes and single markers", () => {
	it("add & update leaves deletions out, match takes all, single keys pick markers", async () => {
		serverMarkers = [synced({ id: "gone", nleId: "n-gone" })];
		const nle = fakeNle(RESOLVE_CAPABILITIES, [
			nleMarker({ nleId: "a", title: "A" }),
			nleMarker({ nleId: "b", title: "B" }),
		]);
		const plan = await planPush({ nle, client, ...ids });
		const preview = previewPush(plan);
		expect([...selectionFor(preview, "add")]).toEqual(["new:0", "new:1"]);
		expect([...selectionFor(preview, "match")]).toEqual(["new:0", "new:1", "gone:0"]);

		await applyPush({ nle, client, ...ids }, plan, { selected: new Set(["new:1"]) });
		expect(pushBody().upserts.map((u: { name: string }) => u.name)).toEqual(["B"]);
		expect(pushBody().deleteIds).toEqual([]);
	});
});

describe("deselected changes", () => {
	it("a push without write only deletes what the user agreed to", async () => {
		serverMarkers = [synced({ id: "gone", nleId: "n-gone" })];
		const nle = fakeNle(RESOLVE_CAPABILITIES, [nleMarker({ nleId: "n2", title: "New" })]);
		const context = { nle, client, ...ids };
		const plan = await planPush(context);
		const keys = new Set(previewPush(plan).removals.map((r) => r.key));
		await applyPush(context, plan, { selected: keys });
		expect(pushBody().upserts).toEqual([]);
		expect(pushBody().deleteIds).toEqual(["gone"]);
		expect(pushBody().summary).toEqual({ postpin: { added: 0, updated: 0, removed: 1 } });
	});

	it("a pull without write leaves the NLE alone", async () => {
		serverMarkers = [serverMarker({ id: "m1" })];
		const nle = fakeNle();
		const context = { nle, client, ...ids };
		const report = await applyPull(context, await planPull(context), { selected: new Set() });
		expect(nle.setMarkers).not.toHaveBeenCalled();
		expect(api.createMarkerSet).not.toHaveBeenCalled();
		expect(report.message).toBe("Nothing to sync.");
	});
});

describe("bringing back deleted markers", () => {
	it("a pull shows markers deleted in the NLE and adds them only when asked", async () => {
		serverMarkers = [synced()];
		const nle = fakeNle();
		const context = { nle, client, ...ids };
		const plan = await planPull(context);
		expect(previewPull(plan).restores.map((r) => [r.kind, r.name])).toEqual([
			["restore", "Marker"],
		]);

		const preview = previewPull(plan);
		const kept = await applyPull(context, plan, {
			selected: selectionFor(preview, "add"),
			previewed: true,
		});
		expect(nle.state.markers).toEqual([]);
		expect(kept.warnings).toEqual([]);

		await applyPull(context, plan, { selected: selectionFor(preview, "match"), previewed: true });
		expect(nle.state.markers).toEqual([expect.objectContaining({ title: "Marker" })]);
		expect(linkBody().links).toEqual([expect.objectContaining({ id: "m1", nleId: "nle-1" })]);
	});

	it("a push shows markers deleted in PostPin and creates them again only when asked", async () => {
		const base = synced();
		deleted = [
			{
				markerId: "m1",
				exportId: "e1",
				nleId: "n1",
				nleTimelineId: NLE_TIMELINE,
				syncHash: base.syncHash,
			},
		];
		const context = { nle: fakeNle(RESOLVE_CAPABILITIES, [nleMarker({})]), client, ...ids };
		const plan = await planPush(context);
		expect(previewPush(plan).restores).toHaveLength(1);

		await applyPush(context, plan, { selected: selectionFor(previewPush(plan), "match") });
		expect(pushBody().upserts).toEqual([expect.objectContaining({ nleId: "n1", name: "Marker" })]);
		expect(pushBody().upserts[0]).not.toHaveProperty("id");
	});
});

describe("pull reports", () => {
	it("says nothing was written when every marker failed, once per reason", async () => {
		serverMarkers = [serverMarker({ id: "a", name: "A" }), serverMarker({ id: "b", name: "B" })];
		const nle = fakeNle();
		nle.setMarkers.mockResolvedValueOnce([
			{ nleId: null, error: "before the timeline" },
			{ nleId: null, error: "before the timeline" },
		]);
		const { report } = await pull(nle);
		expect(report.message).toBe("Nothing could be written to Resolve.");
		expect(report.warnings).toEqual([
			"2 markers couldn't be written to Resolve:",
			'"A", "B": before the timeline',
		]);
		expect(api.linkMarkers).not.toHaveBeenCalled();
	});
});

describe("clearMarkers", () => {
	it("backs up the NLE's markers before deleting them", async () => {
		const nle = fakeNle(RESOLVE_CAPABILITIES, [nleMarker({}), nleMarker({ nleId: "n2" })]);
		const report = await clearMarkers({
			nle,
			client,
			projectId: "p1",
			timelineId: "t1",
			exportId: null,
		});
		expect(api.createMarkerSet).toHaveBeenCalledWith(
			expect.objectContaining({
				body: expect.objectContaining({
					action: "CLEAR",
					nleMarkers: expect.arrayContaining([expect.objectContaining({ nleId: "n2" })]),
					summary: { nle: { added: 0, updated: 0, removed: 2 } },
				}),
			}),
		);
		expect(nle.clearMarkers).toHaveBeenCalled();
		expect(report.markerSetId).toBe("set-1");
	});

	it("doesn't delete when the backup fails", async () => {
		api.createMarkerSet.mockRejectedValueOnce(new Error("offline"));
		const nle = fakeNle(RESOLVE_CAPABILITIES, [nleMarker({})]);
		await expect(
			clearMarkers({ nle, client, projectId: "p1", timelineId: "t1", exportId: null }),
		).rejects.toThrow("offline");
		expect(nle.clearMarkers).not.toHaveBeenCalled();
	});

	it("deletes nothing when another timeline is open than the one shown", async () => {
		const nle = fakeNle(RESOLVE_CAPABILITIES, [nleMarker({})]);
		await expect(
			clearMarkers({
				nle,
				client,
				projectId: "p1",
				timelineId: "t1",
				exportId: null,
				expectedNleTimeline: { id: "other-timeline", name: "Cut 2" },
			}),
		).rejects.toThrow('"Cut 3" is open in Resolve now, not "Cut 2"');
		expect(api.createMarkerSet).not.toHaveBeenCalled();
		expect(nle.clearMarkers).not.toHaveBeenCalled();
	});

	it("takes no backup without markers", async () => {
		const nle = fakeNle();
		await clearMarkers({ nle, client, projectId: "p1", timelineId: "t1", exportId: null });
		expect(api.createMarkerSet).not.toHaveBeenCalled();
	});
});

describe("closed markers (#Done)", () => {
	const closedAt = "2026-11-29T12:00:00.000Z";

	it("a pull leaves out markers closed in PostPin and says so", async () => {
		serverMarkers = [
			serverMarker({ id: "a", categoryId: "c-vfx", description: "Sky", resolvedAt: closedAt }),
			serverMarker({ id: "b", name: "Open one" }),
		];
		const nle = fakeNle();
		const context = { nle, client, ...ids };
		const plan = await planPull(context);
		expect(plan.doneLeftOut.map((m) => m.id)).toEqual(["a"]);
		const preview = previewPull(plan);
		expect(preview.rows.map((r) => r.name)).toEqual(["Open one"]);
		expect(preview.notes).toContain(
			"1 done marker stays in PostPin only. Open it again there to bring it here.",
		);
		await applyPull(context, plan, { selected: selectionFor(preview, "add"), previewed: true });
		expect(nle.state.markers.map((m) => m.title)).toEqual(["Open one"]);
	});

	it("says it in the report when there was no preview", async () => {
		serverMarkers = [
			serverMarker({ id: "a", resolvedAt: closedAt }),
			serverMarker({ id: "b", resolvedAt: closedAt }),
		];
		const { report } = await pull(fakeNle());
		expect(report.message).toBe(
			"Nothing to sync. 2 done markers stay in PostPin only. Open one again there to bring it here.",
		);
	});

	it("a pull takes markers closed in PostPin out of the NLE, with a backup, and unlinks them", async () => {
		const base = synced({ id: "a" });
		serverMarkers = [{ ...base, resolvedAt: closedAt }];
		const nle = fakeNle(RESOLVE_CAPABILITIES, [nleMarker({})]);
		const context = { nle, client, ...ids };
		const plan = await planPull(context);
		const preview = previewPull(plan);
		expect(preview.rows).toEqual([
			expect.objectContaining({ key: "done:0", kind: "done", takenOut: true }),
		]);
		// both modes take it out: it's no deletion
		expect(selectionFor(preview, "add")).toEqual(new Set(["done:0"]));

		const report = await applyPull(context, plan, {
			selected: selectionFor(preview, "add"),
			previewed: true,
		});
		expect(nle.state.markers).toEqual([]);
		expect(report.message).toBe("Synced to Resolve: 1 done taken out.");
		expect(api.createMarkerSet.mock.calls[0]![0].body.summary).toEqual({
			nle: { added: 0, updated: 0, removed: 1 },
		});
		expect(linkBody().links).toEqual([
			{ id: "a", nleId: null, syncHash: hashOf(serverMarkers[0]!) },
		]);
	});

	it("also takes out done markers both sides agreed on (from before)", async () => {
		serverMarkers = [synced({ id: "a", resolvedAt: closedAt })];
		const nle = fakeNle(RESOLVE_CAPABILITIES, [nleMarker({ description: "#Done" })]);
		await pull(nle);
		expect(nle.state.markers).toEqual([]);
	});

	it("keeps a done marker changed in the NLE until a push took the change", async () => {
		serverMarkers = [synced({ id: "a", resolvedAt: closedAt })];
		const nle = fakeNle(RESOLVE_CAPABILITIES, [
			nleMarker({ title: "Renamed", description: "#Done" }),
		]);
		const { plan } = await pull(nle);
		expect(plan.done).toEqual([]);
		expect(plan.keptInNle).toHaveLength(1);
		expect(nle.state.markers).toHaveLength(1);
	});

	it("leaves the marker in the NLE when its row is left out", async () => {
		serverMarkers = [{ ...synced({ id: "a" }), resolvedAt: closedAt }];
		const nle = fakeNle(RESOLVE_CAPABILITIES, [nleMarker({})]);
		const context = { nle, client, ...ids };
		const plan = await planPull(context);
		await applyPull(context, plan, { selected: new Set(), previewed: true });
		expect(nle.state.markers).toHaveLength(1);
		expect(api.linkMarkers).not.toHaveBeenCalled();
	});

	it("stays linked when the NLE can't remove it, so the next pull offers it again", async () => {
		serverMarkers = [{ ...synced({ id: "a" }), resolvedAt: closedAt }];
		const nle = fakeNle(RESOLVE_CAPABILITIES, [nleMarker({})]);
		nle.removeMarkers.mockRejectedValueOnce(new Error("locked"));
		const { report } = await pull(nle);
		expect(report.warnings).toContain("Some markers couldn't be deleted: locked");
		expect(api.linkMarkers).not.toHaveBeenCalled();
	});

	it("a done marker missing from the NLE isn't deleted there, nor brought back", async () => {
		// taken out by an earlier sync, but still linked (e.g. the unlink failed)
		serverMarkers = [synced({ id: "a", resolvedAt: closedAt })];
		const pushPlan = await planPush({ nle: fakeNle(), client, ...ids });
		expect(pushPlan.deletedInNle).toEqual([]);
		const pullPlan = await planPull({ nle: fakeNle(), client, ...ids });
		expect(pullPlan.deletedInNle).toEqual([]);
		expect(pullPlan.add).toEqual([]);
	});

	it("a marker opened again in PostPin comes back with the next pull", async () => {
		// taken out and unlinked as done, then opened again
		serverMarkers = [
			serverMarker({ id: "a", syncHash: hashOf(serverMarker({ resolvedAt: closedAt })) }),
		];
		const nle = fakeNle();
		await pull(nle);
		expect(nle.state.markers.map((m) => m.title)).toEqual(["Marker"]);
	});

	it("a push closes markers tagged #Done in the NLE, takes them out and reopens the ones that lost it", async () => {
		serverMarkers = [
			synced({ id: "a", nleId: "na" }),
			synced({ id: "b", nleId: "nb", categoryId: "c-vfx", resolvedAt: closedAt }),
		];
		const nle = fakeNle(RESOLVE_CAPABILITIES, [
			nleMarker({ nleId: "na", description: "#done" }),
			nleMarker({ nleId: "nb", description: "#VFX\n\n" }),
		]);
		const { plan, report } = await push(nle);
		const rows = previewPush(plan).rows;
		expect(rows.map((r) => r.changes)).toEqual([["Closed", "Taken out of Resolve"], ["Reopened"]]);
		expect(rows.map((r) => r.takenOut)).toEqual([true, false]);
		expect(pushBody().upserts).toEqual([
			expect.objectContaining({ id: "a", resolved: true, description: "" }),
			expect.objectContaining({ id: "b", resolved: false, categoryId: "c-vfx" }),
		]);
		expect(pushBody().summary).toEqual({
			postpin: { added: 0, updated: 2, removed: 0 },
			nle: { added: 0, updated: 0, removed: 1 },
		});
		expect(nle.state.markers.map((m) => m.nleId)).toEqual(["nb"]);
		expect(linkBody().links).toEqual([{ id: "a", nleId: null, syncHash: expect.any(String) }]);
		expect(report.message).toBe(
			"Synced to PostPin: 2 updated. 1 done marker taken out of Resolve.",
		);
	});

	it("a new marker typed with #Done is created closed and taken out", async () => {
		const nle = fakeNle(RESOLVE_CAPABILITIES, [nleMarker({ nleId: "n1", description: "#Done" })]);
		await push(nle);
		expect(pushBody().upserts[0]).toMatchObject({ resolved: true, nleId: "n1" });
		expect(nle.state.markers).toEqual([]);
		// the id PostPin gave the new marker
		expect(linkBody().links).toEqual([{ id: "x0", nleId: null, syncHash: expect.any(String) }]);
	});

	it("a push keeps the closed markers in the NLE when it can't remove them", async () => {
		serverMarkers = [synced({ id: "a" })];
		const nle = fakeNle(RESOLVE_CAPABILITIES, [nleMarker({ description: "#Done" })]);
		nle.removeMarkers.mockRejectedValueOnce(new Error("locked"));
		const { report } = await push(nle);
		expect(report.message).toBe("Synced to PostPin: 1 updated.");
		expect(report.warnings).toContain("The closed markers couldn't be taken out: locked");
		expect(api.linkMarkers).not.toHaveBeenCalled();
	});

	it("reads the category before #Done, also an unknown one", async () => {
		const nle = fakeNle(RESOLVE_CAPABILITIES, [
			nleMarker({ nleId: "n1", description: "#Sound #Done" }),
		]);
		await push(nle);
		expect(api.createCategory).toHaveBeenCalledWith(
			expect.objectContaining({ body: expect.objectContaining({ name: "Sound" }) }),
		);
		expect(pushBody().upserts[0]).toMatchObject({ resolved: true, description: "" });
	});

	it("a marker closed in PostPin only isn't pushed back open", async () => {
		const base = synced();
		serverMarkers = [{ ...base, resolvedAt: closedAt }];
		const pushed = await push(fakeNle(RESOLVE_CAPABILITIES, [nleMarker({})]));
		expect(pushed.plan.keptInPostPin).toHaveLength(1);
		expect(pushed.plan.update).toEqual([]);
	});

	it("open markers keep the hash they had before markers could be closed", () => {
		const state = { name: "A", description: "", frame: 1, duration: 0, categoryName: "VFX" };
		expect(syncHash({ ...state, resolved: false })).not.toBe(
			syncHash({ ...state, resolved: true }),
		);
		// what syncHash gave for this state before markers could be closed
		expect(syncHash({ ...state, resolved: false })).toBe("1lle7p082hh");
	});
});

describe("filter", () => {
	const closedAt = "2026-11-29T12:00:00.000Z";
	const only = (...names: string[]): SyncScope => ({
		categories: new Set(names.map((n) => n.toLowerCase())),
		status: null,
	});

	/** plans, picks the mode's rows in the filter, applies them with the filter */
	async function filteredPush(nle: ReturnType<typeof fakeNle>, scope: SyncScope, mode: SyncMode) {
		const context = { nle, client, ...ids };
		const plan = await planPush(context);
		const selected = selectionFor(previewPush(plan), mode, scope);
		return { plan, report: await applyPush(context, plan, { selected, scope, previewed: true }) };
	}

	async function filteredPull(nle: ReturnType<typeof fakeNle>, scope: SyncScope, mode: SyncMode) {
		const context = { nle, client, ...ids };
		const plan = await planPull(context);
		const selected = selectionFor(previewPull(plan), mode, scope);
		return { plan, report: await applyPull(context, plan, { selected, scope, previewed: true }) };
	}

	it("matches a marker when one of its sides is in the filter", () => {
		const vfx = { categoryName: "VFX", resolved: false };
		const sound = { categoryName: "Sound", resolved: true };
		expect(inScope([vfx], only("vfx"))).toBe(true);
		expect(inScope([sound], only("VFX"))).toBe(false);
		expect(inScope([sound, vfx], only("VFX"))).toBe(true);
		expect(inScope([vfx], { categories: null, status: "resolved" })).toBe(false);
		expect(inScope([vfx, sound], { categories: null, status: "resolved" })).toBe(true);
		// both conditions on the same side
		expect(inScope([vfx, sound], { categories: new Set(["vfx"]), status: "resolved" })).toBe(false);
	});

	it("a push with match only creates and deletes markers in the filter", async () => {
		serverMarkers = [
			synced({ id: "gone-vfx", nleId: "g1", categoryId: "c-vfx" }),
			synced({ id: "gone-blue", nleId: "g2" }),
		];
		const nle = fakeNle(RESOLVE_CAPABILITIES, [
			nleMarker({ nleId: "a", title: "VFX one", description: "#VFX" }),
			nleMarker({ nleId: "b", title: "Blue one" }),
		]);
		const { report } = await filteredPush(nle, only("VFX"), "match");
		expect(pushBody().upserts.map((u: { name: string }) => u.name)).toEqual(["VFX one"]);
		expect(pushBody().deleteIds).toEqual(["gone-vfx"]);
		// an information in the message, no warning: the user chose the filter
		expect(report.message).toBe("Synced to PostPin: 1 new, 1 deleted. 1 left out by the filter.");
		expect(report.warnings).toEqual([]);
	});

	it("a pull with match leaves markers outside the filter on both sides alone", async () => {
		deleted = [
			{ markerId: "x", exportId: "e1", nleId: "n-old", nleTimelineId: null, syncHash: null },
		];
		serverMarkers = [
			serverMarker({ id: "v", name: "VFX one", categoryId: "c-vfx" }),
			serverMarker({ id: "b", name: "Blue one" }),
		];
		const nle = fakeNle(RESOLVE_CAPABILITIES, [nleMarker({ nleId: "n-old", title: "Old" })]);
		await filteredPull(nle, only("VFX"), "match");
		expect(nle.state.markers.map((m) => m.title)).toEqual(["Old", "VFX one"]);
		expect(nle.removeMarkers).not.toHaveBeenCalled();
		expect(linkBody().forgetDeleted).toEqual([]);
	});

	it("never takes rows outside the filter, even when they are selected", async () => {
		const nle = fakeNle(RESOLVE_CAPABILITIES, [
			nleMarker({ nleId: "a", title: "VFX one", description: "#VFX" }),
			nleMarker({ nleId: "b", title: "Blue one" }),
		]);
		const context = { nle, client, ...ids };
		const plan = await planPush(context);
		await applyPush(context, plan, {
			selected: selectionFor(previewPush(plan), "add"),
			scope: only("VFX"),
		});
		expect(pushBody().upserts.map((u: { name: string }) => u.name)).toEqual(["VFX one"]);
	});

	it("syncs a marker moved out of the filter's category, so PostPin learns it left", async () => {
		serverMarkers = [synced({ categoryId: "c-vfx" })];
		const nle = fakeNle(RESOLVE_CAPABILITIES, [nleMarker({ description: "" })]);
		const { plan } = await filteredPush(nle, only("VFX"), "add");
		expect(previewPush(plan).rows[0]!.changes).toEqual(["Category: VFX → Resolve Blue"]);
		expect(pushBody().upserts).toEqual([
			expect.objectContaining({ id: "m1", categoryId: "c-blue" }),
		]);
	});

	it("an open-only push still closes a marker tagged #Done in the NLE", async () => {
		serverMarkers = [
			synced({ id: "a", nleId: "na" }),
			synced({ id: "b", nleId: "nb", resolvedAt: closedAt }),
		];
		const nle = fakeNle(RESOLVE_CAPABILITIES, [
			nleMarker({ nleId: "na", description: "#Done" }),
			nleMarker({ nleId: "nb", title: "Renamed", description: "#Done" }),
		]);
		await filteredPush(nle, { categories: null, status: "open" }, "add");
		expect(pushBody().upserts).toEqual([expect.objectContaining({ id: "a", resolved: true })]);
	});

	it("doesn't refresh links or warn about markers outside the filter", async () => {
		const base = synced({ id: "kept", nleId: "n1" });
		serverMarkers = [
			{ ...base, name: "Changed in the browser" },
			synced({ id: "relink", nleId: "old-id", categoryId: "c-blue" }),
			synced({ id: "gone", nleId: "n-gone" }),
		];
		const nle = fakeNle(RESOLVE_CAPABILITIES, [
			nleMarker({ nleId: "n1" }),
			nleMarker({ nleId: "n2", customData: '{"__postpin":1,"id":"relink"}' }),
		]);
		const context = { nle, client, ...ids };
		const plan = await planPush(context);
		expect(plan.link).toHaveLength(1);
		const report = await applyPush(context, plan, { selected: new Set(), scope: only("VFX") });
		expect(api.syncMarkers).not.toHaveBeenCalled();
		expect(report.warnings).toEqual([]);
	});

	it("lists the categories of both sides with their rows", async () => {
		serverMarkers = [synced({ categoryId: "c-vfx" })];
		const nle = fakeNle(RESOLVE_CAPABILITIES, [
			nleMarker({ nleId: "n1", description: "" }),
			nleMarker({ nleId: "n2", description: "#vfx" }),
			nleMarker({ nleId: "n3", description: "#Sound\n\nhum" }),
		]);
		const preview = previewPush(await planPush({ nle, client, ...ids }));
		expect(previewCategories(preview)).toEqual([
			{ name: "Resolve Blue", rows: 1 },
			{ name: "Sound", rows: 1 },
			{ name: "VFX", rows: 2 },
		]);
		expect(preview.categoryColors.vfx).toBe("#FF0000");
	});

	it("a later sync without filter carries on with the markers left out", async () => {
		serverMarkers = [
			synced({ id: "v", nleId: "nv", categoryId: "c-vfx" }),
			synced({ id: "b", nleId: "nb" }),
		];
		const nle = fakeNle(RESOLVE_CAPABILITIES, [
			nleMarker({ nleId: "nv", title: "V2", description: "#VFX" }),
			nleMarker({ nleId: "nb", title: "B2" }),
		]);
		await filteredPush(nle, only("VFX"), "add");
		expect(pushBody().upserts.map((u: { id: string }) => u.id)).toEqual(["v"]);

		api.syncMarkers.mockClear();
		await push(nle);
		expect(pushBody().upserts.map((u: { id: string; name: string }) => [u.id, u.name])).toEqual([
			["v", "V2"],
			["b", "B2"],
		]);
	});
});

describe("host categories", () => {
	const BASELIGHT: Capabilities = {
		hostName: "Baselight",
		palette: [
			{ id: "DefaultMarkCat", hex: "#808080", name: "Default Mark Category" },
			{ id: "Notes", hex: "#FF0000" },
		],
		renderPresets: false,
		renderToDisk: false,
		snapshotClips: true,
		customMarkerData: true,
		createsCategories: true,
	};

	/** A Baselight-like NLE that adds categories to its palette */
	function baselight(add = (c: NewCategory) => ({ id: c.name, hex: c.hex })) {
		const palette = [...(BASELIGHT.palette as PaletteColor[])];
		const nle = fakeNle(BASELIGHT);
		nle.getCapabilities.mockImplementation(async () => ({ ...BASELIGHT, palette: [...palette] }));
		const ensureCategories = vi.fn(async (categories: NewCategory[]) => {
			for (const category of categories) palette.push(add(category));
			return [...palette];
		});
		return { nle: Object.assign(nle, { ensureCategories }), ensureCategories, palette };
	}

	it("gives a category named after a host color that color, not the nearest one", async () => {
		// red in PostPin, but named after Resolve's green
		categories.push({ id: "c-green", name: "resolve green", color: "#FF0000" });
		serverMarkers = [serverMarker({ id: "g", categoryId: "c-green" })];
		const nle = fakeNle();
		await pull(nle);
		expect(nle.state.markers[0]).toMatchObject({ color: "Green", description: "" });
	});

	it("adds a missing Baselight category once and writes the markers into it, without tag", async () => {
		categories.push({ id: "c-bl-vfx", name: "Baselight VFX", color: "#00FF00" });
		serverMarkers = [
			serverMarker({ id: "a", categoryId: "c-bl-vfx", description: "Sky" }),
			serverMarker({ id: "b", categoryId: "c-bl-vfx" }),
			serverMarker({ id: "c", categoryId: "c-vfx", description: "Fix" }),
		];
		const { nle, ensureCategories } = baselight();
		const { report } = await pull(nle);
		expect(ensureCategories).toHaveBeenCalledExactlyOnceWith([{ name: "VFX", hex: "#00FF00" }]);
		expect(nle.state.markers.map((m) => [m.color, m.description])).toEqual([
			["VFX", "Sky"],
			["VFX", ""],
			// a category not named after Baselight stays a tag
			["Notes", "#VFX\n\nFix"],
		]);
		expect(report.warnings).toEqual([]);
	});

	it("doesn't add categories Baselight has, by name without case", async () => {
		categories.push({ id: "c-notes", name: "Baselight notes", color: "#0000FF" });
		serverMarkers = [serverMarker({ id: "a", categoryId: "c-notes" })];
		const { nle, ensureCategories } = baselight();
		await pull(nle);
		expect(ensureCategories).not.toHaveBeenCalled();
		expect(nle.state.markers[0]).toMatchObject({ color: "Notes", description: "" });
	});

	it("keeps the tag and warns when Baselight couldn't add the category", async () => {
		categories.push({ id: "c-bl-vfx", name: "Baselight VFX", color: "#00FF00" });
		serverMarkers = [serverMarker({ id: "a", categoryId: "c-bl-vfx" })];
		const { nle, ensureCategories } = baselight();
		ensureCategories.mockRejectedValueOnce(new Error("Scene is read only"));
		const { report } = await pull(nle);
		expect(nle.state.markers[0]!.description).toBe("#Baselight VFX");
		expect(report.warnings).toEqual([
			'The category "VFX" couldn\'t be added in Baselight, the markers carry it as tag: Scene is read only',
		]);
	});

	it("keeps the tag when the category is missing from the palette after adding", async () => {
		categories.push({ id: "c-bl-vfx", name: "Baselight VFX", color: "#00FF00" });
		serverMarkers = [serverMarker({ id: "a", categoryId: "c-bl-vfx" })];
		const { nle } = baselight(() => ({ id: "Other", hex: "#000000" }));
		const { report } = await pull(nle);
		expect(nle.state.markers[0]!.description).toBe("#Baselight VFX");
		expect(report.warnings[0]).toMatch(/couldn't be added in Baselight/);
	});

	it("never asks hosts that can't add categories", async () => {
		categories.push({ id: "c-res", name: "Resolve Teal", color: "#00FF00" });
		serverMarkers = [serverMarker({ id: "a", categoryId: "c-res" })];
		const nle = fakeNle();
		const ensureCategories = vi.fn();
		await pull(Object.assign(nle, { ensureCategories }));
		expect(ensureCategories).not.toHaveBeenCalled();
		expect(nle.state.markers[0]!.description).toBe("#Resolve Teal");
	});

	it("a mark in the added category comes back in the same PostPin category", async () => {
		categories.push({ id: "c-bl-vfx", name: "Baselight VFX", color: "#00FF00" });
		serverMarkers = [serverMarker({ id: "a", categoryId: "c-bl-vfx" })];
		const { nle } = baselight();
		await pull(nle);
		serverMarkers = [];
		nle.state.markers[0]!.customData = null;
		await push(nle);
		expect(api.createCategory).not.toHaveBeenCalled();
		expect(pushBody().upserts[0]).toMatchObject({ categoryId: "c-bl-vfx", description: "" });
	});
});
