import { beforeEach, describe, expect, it, vi } from "vitest";
import { RESOLVE_CAPABILITIES, fakeNle } from "./fakes.ts";
import type { NleMarker } from "../src/bridge.ts";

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
	applyLanes,
	bulkMoves,
	laneCategories,
	planLanes,
	type LaneRow,
	type LanesPlan,
	type StagedMove,
} from "../src/lanes.ts";
import { TimelineChangedError } from "../src/openTimeline.ts";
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
	responses?: unknown[];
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

/** A server marker synced with the NLE marker nleId in its current state */
const synced = (nleId: string, overrides: Partial<ServerMarker> = {}) => {
	const marker = serverMarker({ nleId, nleTimelineId: NLE_TIMELINE, ...overrides });
	return { ...marker, syncHash: hashOf(marker) };
};

beforeEach(() => {
	categories = [
		{ id: "c-vfx", name: "VFX", color: "#FF0000" },
		{ id: "c-blue", name: "Resolve Blue", color: "#0000FF" },
	];
	serverMarkers = [];
	deleted = [];
	for (const fn of Object.values(api)) fn.mockReset();
	api.recordNleChanges.mockResolvedValue({ data: undefined });
	api.getCategories.mockImplementation(async () => ({ data: categories.map((c) => ({ ...c })) }));
	api.createCategory.mockImplementation(async ({ body }) => {
		const category = { id: `c-new-${categories.length}`, ...body };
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
	api.createMarkerSet.mockResolvedValue({ data: { id: "set-pull" } });
});

const context = (nle: ReturnType<typeof fakeNle>) => ({ nle, client, ...ids });
const row = (lanes: LanesPlan, key: string) => lanes.rows.find((r) => r.key === key)!;
const stage = (r: LaneRow, move: StagedMove["move"]): StagedMove => ({
	key: r.key,
	move,
	fingerprint: r.fingerprint,
});

/** The markers of a typical state: one of each kind */
function mixed() {
	const nle = fakeNle(RESOLVE_CAPABILITIES, [
		nleMarker({ nleId: "n1", title: "Same", frame: 100 }),
		nleMarker({ nleId: "n2", title: "Moved in the program", frame: 260 }),
		nleMarker({ nleId: "n3", title: "Only in the program", frame: 300 }),
		nleMarker({ nleId: "n4", title: "Done in PostPin", frame: 400 }),
	]);
	serverMarkers = [
		synced("n1", { id: "m1", name: "Same", frame: 100 }),
		synced("n2", { id: "m2", name: "Moved in the program", frame: 200 }),
		serverMarker({ id: "m5", name: "Only in PostPin", frame: 50 }),
		{
			...synced("n4", { id: "m4", name: "Done in PostPin", frame: 400 }),
			resolvedAt: "2026-12-01T00:00:00.000Z",
		},
		{
			...serverMarker({ id: "m6", name: "Done, not in the program", frame: 500 }),
			resolvedAt: "2026-12-01T00:00:00.000Z",
		},
	];
	return nle;
}

describe("planLanes", () => {
	it("lines up both sides, one row per marker by frame, with the moves the rules allow", async () => {
		const nle = mixed();
		const lanes = await planLanes(context(nle));

		expect(nle.getMarkers).toHaveBeenCalledTimes(1);
		expect(lanes.rows.map((r) => r.key)).toEqual(["m5", "m1", "m2", "nle:n3", "m4", "m6"]);

		const only = row(lanes, "m5");
		expect([only.nle, only.pp?.state, only.push, only.pull?.move]).toEqual([
			null,
			"new",
			null,
			"toNle",
		]);

		const same = row(lanes, "m1");
		expect([same.nle?.state, same.pp?.state, same.push, same.pull]).toEqual([
			"same",
			"same",
			null,
			null,
		]);

		const moved = row(lanes, "m2");
		expect(moved.nle?.state).toBe("changed");
		expect(moved.nle?.changes).toEqual(["Moved"]);
		expect(moved.pp?.state).toBe("same");
		expect(moved.push).toMatchObject({ move: "toPP", bulk: true });
		expect(moved.pull).toBeNull();

		const programOnly = row(lanes, "nle:n3");
		expect([programOnly.nle?.state, programOnly.pp, programOnly.push?.move]).toEqual([
			"new",
			null,
			"toPP",
		]);

		const done = row(lanes, "m4");
		expect([done.pp?.state, done.pull?.move, done.pull?.bulk]).toEqual(["done", "outNle", true]);

		// done and out of the program: it stays in PostPin, nothing to do
		const leftOut = row(lanes, "m6");
		expect([leftOut.nle, leftOut.pp?.state, leftOut.push, leftOut.pull]).toEqual([
			null,
			"done",
			null,
			null,
		]);
	});

	it("offers both sides for a marker changed on both, and marks it a conflict", async () => {
		const nle = fakeNle(RESOLVE_CAPABILITIES, [nleMarker({ nleId: "n1", title: "Program" })]);
		serverMarkers = [{ ...synced("n1"), name: "PostPin" }];
		const lanes = await planLanes(context(nle));
		const r = row(lanes, "m1");
		expect(r.conflict).toBe(true);
		expect([r.nle?.state, r.pp?.state]).toEqual(["changed", "changed"]);
		expect([r.push?.move, r.pull?.move]).toEqual(["toPP", "toNle"]);
		expect(r.pp?.changes).toEqual(['Name: "Program" → "PostPin"']);
	});

	it("shows a marker deleted in the program as its shadow, to delete in PostPin or bring back", async () => {
		const nle = fakeNle(RESOLVE_CAPABILITIES, []);
		serverMarkers = [synced("n1")];
		const r = row(await planLanes(context(nle)), "m1");
		expect([r.nle?.state, r.pp?.state]).toEqual(["deleted", "same"]);
		expect(r.push).toMatchObject({ move: "delPP", bulk: false });
		expect(r.pull).toMatchObject({ move: "toNle", bulk: false });
	});

	it("shows a marker deleted in PostPin as its shadow, to delete in the program or bring back", async () => {
		const nle = fakeNle(RESOLVE_CAPABILITIES, [nleMarker({ nleId: "n1" })]);
		const marker = synced("n1");
		deleted = [
			{
				markerId: "m1",
				exportId: "e1",
				nleId: "n1",
				nleTimelineId: NLE_TIMELINE,
				syncHash: marker.syncHash,
			},
		];
		const r = row(await planLanes(context(nle)), "nle:n1");
		expect([r.nle?.state, r.pp?.state]).toEqual(["same", "deleted"]);
		expect(r.push).toMatchObject({ move: "toPP", bulk: false });
		expect(r.pull).toMatchObject({ move: "delNle", bulk: false });
	});
});

describe("bulk moves", () => {
	it("send and get take the new and changed markers, match the deletions too, all in the filter", async () => {
		const nle = mixed();
		serverMarkers.push(synced("gone", { id: "m7", name: "Deleted in the program", frame: 600 }));
		const lanes = await planLanes(context(nle));
		const keys = (moves: StagedMove[]) => moves.map((m) => `${m.key}:${m.move}`);

		expect(keys(bulkMoves(lanes.rows, "send"))).toEqual(["m2:toPP", "nle:n3:toPP"]);
		expect(keys(bulkMoves(lanes.rows, "get"))).toEqual(["m5:toNle", "m4:outNle"]);
		expect(keys(bulkMoves(lanes.rows, "matchPostPin"))).toEqual([
			"m2:toPP",
			"nle:n3:toPP",
			"m7:delPP",
		]);
		expect(keys(bulkMoves(lanes.rows, "matchNle"))).toEqual(["m5:toNle", "m4:outNle", "m7:toNle"]);
		expect(keys(bulkMoves(lanes.rows, "get", { categories: null, status: "resolved" }))).toEqual([
			"m4:outNle",
		]);
	});

	it("lists the categories of both sides", async () => {
		const lanes = await planLanes(context(mixed()));
		expect(laneCategories(lanes.rows)).toEqual([{ name: "Resolve Blue", rows: 6 }]);
	});

	it("carries each side's note, without the program's #tags", async () => {
		const nle = fakeNle(RESOLVE_CAPABILITIES, [
			nleMarker({ nleId: "n1", description: "#VFX\nPaint out the boom" }),
		]);
		serverMarkers = [serverMarker({ id: "m9", description: "Warmer, please", frame: 300 })];
		const lanes = await planLanes(context(nle));
		expect(row(lanes, "nle:n1").nle?.description).toBe("Paint out the boom");
		expect(row(lanes, "m9").pp?.description).toBe("Warmer, please");
	});
});

describe("applyLanes", () => {
	it("applies both directions in one action with one backup of both sides", async () => {
		const nle = mixed();
		const lanes = await planLanes(context(nle));
		const result = await applyLanes(context(nle), [
			stage(row(lanes, "m2"), "toPP"),
			stage(row(lanes, "m5"), "toNle"),
			stage(row(lanes, "m4"), "outNle"),
		]);

		expect(result.status).toBe("applied");
		if (result.status !== "applied") return;
		expect(result.report.markerSetId).toBe("set-push");
		expect(api.createMarkerSet).not.toHaveBeenCalled();
		expect(api.syncMarkers).toHaveBeenCalledTimes(1);
		const body = api.syncMarkers.mock.calls[0]![0].body;
		expect(body.summary).toEqual({
			postpin: { added: 0, updated: 1, removed: 0 },
			nle: { added: 1, updated: 0, removed: 1 },
		});
		expect(api.recordNleChanges.mock.calls[0]![0]).toMatchObject({
			path: { markerSetId: "set-push" },
			body: { added: [{ title: "Only in PostPin" }], updated: [], removed: [3] },
		});
		// the backup holds the program's markers from before
		expect(body.nleMarkers.map((m: NleMarker) => m.nleId)).toEqual(["n1", "n2", "n3", "n4"]);
		expect(body.upserts).toContainEqual(expect.objectContaining({ id: "m2", frame: 260 }));

		expect(nle.removeMarkers).toHaveBeenCalledWith(["n4"]);
		expect(nle.state.markers.map((m) => m.title)).toContain("Only in PostPin");
		expect(api.linkMarkers).toHaveBeenCalledTimes(1);
		const links = api.linkMarkers.mock.calls[0]![0].body.links;
		expect(links).toContainEqual(expect.objectContaining({ id: "m5", nleId: "nle-1" }));
		expect(links).toContainEqual(expect.objectContaining({ id: "m4", nleId: null }));
		expect(result.report.message).toBe(
			"Synced. PostPin: 1 updated · Resolve: 1 new, 1 done taken out.",
		);
	});

	it("backs up the program only when nothing goes to PostPin", async () => {
		const nle = mixed();
		const lanes = await planLanes(context(nle));
		const result = await applyLanes(context(nle), [stage(row(lanes, "m5"), "toNle")]);
		expect(result.status).toBe("applied");
		expect(api.syncMarkers).not.toHaveBeenCalled();
		expect(api.createMarkerSet).toHaveBeenCalledWith(
			expect.objectContaining({
				body: expect.objectContaining({
					action: "PULL",
					summary: { nle: { added: 1, updated: 0, removed: 0 } },
				}),
			}),
		);
	});

	it("writes nothing when a staged marker changed since, and hands back the fresh lanes", async () => {
		const nle = mixed();
		const lanes = await planLanes(context(nle));
		const staged = [stage(row(lanes, "m2"), "toPP"), stage(row(lanes, "m5"), "toNle")];
		nle.state.markers.find((m) => m.nleId === "n2")!.frame = 270;

		const result = await applyLanes(context(nle), staged);
		expect(result.status).toBe("stale");
		if (result.status !== "stale") return;
		expect(result.changed).toEqual(["m2"]);
		expect(row(result.lanes, "m2").nle?.frame).toBe(270);
		expect(api.syncMarkers).not.toHaveBeenCalled();
		expect(api.createMarkerSet).not.toHaveBeenCalled();
		expect(nle.setMarkers).not.toHaveBeenCalled();
	});

	it("writes nothing when another timeline is open in the program than the one shown", async () => {
		const nle = mixed();
		const lanes = await planLanes(context(nle));
		const staged = [stage(row(lanes, "m2"), "toPP"), stage(row(lanes, "m5"), "toNle")];
		nle.getTimelineInfo.mockResolvedValue({
			name: "Cut 4",
			id: "other-timeline",
			projectId: "nle-project",
			projectName: "Feature",
		});

		const expectedNleTimeline = { id: NLE_TIMELINE, name: "Cut 3" };
		const result = applyLanes({ ...context(nle), expectedNleTimeline }, staged);
		await expect(result).rejects.toBeInstanceOf(TimelineChangedError);
		await expect(result).rejects.toThrow('"Cut 4" is open in Resolve now, not "Cut 3"');
		expect(api.syncMarkers).not.toHaveBeenCalled();
		expect(api.createMarkerSet).not.toHaveBeenCalled();
		expect(nle.setMarkers).not.toHaveBeenCalled();
	});

	it("deletes on the target only what was staged", async () => {
		const nle = fakeNle(RESOLVE_CAPABILITIES, []);
		serverMarkers = [synced("n1"), synced("n2", { id: "m2", frame: 300 })];
		const lanes = await planLanes(context(nle));
		await applyLanes(context(nle), [stage(row(lanes, "m1"), "delPP")]);
		expect(api.syncMarkers.mock.calls[0]![0].body.deleteIds).toEqual(["m1"]);
	});

	it("takes the markers a push closes out of the program together with the pull's", async () => {
		const nle = fakeNle(RESOLVE_CAPABILITIES, [
			nleMarker({ nleId: "n1", description: "#Done" }),
			nleMarker({ nleId: "n2", title: "Deleted in PostPin", frame: 300 }),
		]);
		serverMarkers = [synced("n1")];
		deleted = [
			{ markerId: "m2", exportId: "e1", nleId: "n2", nleTimelineId: NLE_TIMELINE, syncHash: null },
		];
		const lanes = await planLanes(context(nle));
		await applyLanes(context(nle), [
			stage(row(lanes, "m1"), "toPP"),
			stage(row(lanes, "nle:n2"), "delNle"),
		]);
		expect(nle.removeMarkers).toHaveBeenCalledTimes(1);
		expect(nle.removeMarkers).toHaveBeenCalledWith(["n2", "n1"]);
		expect(api.syncMarkers.mock.calls[0]![0].body.summary.nle).toEqual({
			added: 0,
			updated: 0,
			removed: 2,
		});
		const link = api.linkMarkers.mock.calls[0]![0].body;
		expect(link.links).toContainEqual(expect.objectContaining({ id: "m1", nleId: null }));
		expect(link.forgetDeleted).toEqual(["m2"]);
	});

	it("doesn't let the pull's link refresh undo a marker the push just updated", async () => {
		// changed in the program only, and not linked to this timeline yet: both plans touch it
		const nle = fakeNle(RESOLVE_CAPABILITIES, [
			nleMarker({ nleId: "n1", title: "New name" }),
			nleMarker({ nleId: "n2", frame: 300 }),
		]);
		serverMarkers = [
			{ ...synced("n1"), nleTimelineId: "other-timeline" },
			serverMarker({ id: "m3", name: "Only in PostPin", frame: 500 }),
		];
		const lanes = await planLanes(context(nle));
		await applyLanes(context(nle), [
			stage(row(lanes, "m1"), "toPP"),
			stage(row(lanes, "m3"), "toNle"),
		]);
		const links = api.linkMarkers.mock.calls[0]![0].body.links;
		expect(links.map((l: { id: string }) => l.id)).not.toContain("m1");
	});
});
