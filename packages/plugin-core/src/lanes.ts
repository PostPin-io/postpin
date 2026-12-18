import { createMarkerSet, resolveMarkers, syncMarkers } from "@postpin-io/api-client-ts";
import { changedAny } from "@postpin-io/shared/logic/marker-sets";
import type { FrameRate } from "@postpin-io/shared/types/TimelineSnapshot";

import type { NleMarker } from "./bridge";
import { colorToHex } from "./colors";
import {
	ALL_MARKERS,
	categoryColors,
	classifyPull,
	classifyPush,
	closedIds,
	count,
	describeChanges,
	describeFailures,
	inScope,
	load,
	nleState,
	pairMarkers,
	pullSummary,
	pushSummary,
	pushUpserts,
	rowKey,
	selectPull,
	selectPush,
	serverState,
	takeOutDone,
	toSnapshot,
	writeToNle,
	type Loaded,
	type PullPlan,
	type PushPlan,
	type ScopeSide,
	type ServerMarker,
	type SyncContext,
	type SyncReport,
	type SyncScope,
} from "./sync";
import { syncHash, type SyncState } from "./syncHash";

// The marker lanes: both sides of a sync at once, one row per marker. The program's markers in one
// lane, the export's in the other; a marker sits in the lane where it exists. Each row offers the
// moves the sync rules allow (see sync.ts): at most one towards PostPin (copy it there, or delete
// it there) and one towards the program (copy it there, delete it there, or take a done marker
// out). The user stages moves; applying them writes both directions in one action, with one backup
// of both sides, so one undo takes it all back.
//
// The rows come from the push and the pull plan of the same loaded markers, so the lanes follow
// the very rules a push or pull follows. A move names the plan row it applies (DiffRow.key).

/**
 * toPP: copy to PostPin (new, changed, or back after it was deleted there)
 * toNle: copy into the program (new, changed, or back after it was deleted there)
 * delPP / delNle: delete it on that side, it's gone from the other one
 * outNle: done in PostPin, take it out of the program (it stays in PostPin)
 */
export type LaneMove = "toPP" | "toNle" | "delPP" | "delNle" | "outNle";

/** The side a move changes */
export const moveTarget = (move: LaneMove): "nle" | "pp" =>
	move === "toPP" || move === "delPP" ? "pp" : "nle";

/**
 * same: as on the other side (or as at the last sync)
 * new: only on this side
 * changed: changed on this side since the last sync
 * done: closed in PostPin
 * deleted: deleted on this side since the last sync, still on the other one (shown as its shadow)
 */
export type LaneState = "same" | "new" | "changed" | "done" | "deleted";

export interface LaneSide {
	/** the marker on this side: the NLE's id, or PostPin's; null for a shadow of a deleted one */
	id: string | null;
	state: LaneState;
	name: string;
	/** the marker's note, without the plugin's #tags; "" when it has none */
	description: string;
	/** on the program's timeline, both lanes alike (PostPin frames are shifted by the offset) */
	frame: number;
	categoryName: string;
	/** "#rrggbb" */
	color: string;
	resolved: boolean;
	/** for "changed": how this side differs from the other one, e.g. 'Name: "A" → "B"' */
	changes: string[];
	/** replies in PostPin */
	replies: number;
}

export interface LaneOption {
	move: LaneMove;
	/** the plan row the move applies, DiffRow.key of previewPush (toPP, delPP) or previewPull */
	key: string;
	/** part of "Send all" / "Get all" (add & update); the others only with "Match" or a click */
	bulk: boolean;
}

export interface LaneRow {
	/** the marker: its PostPin id, else "nle:" and its NLE id */
	key: string;
	/** on the program's timeline, for sorting and the mini timeline */
	frame: number;
	nle: LaneSide | null;
	pp: LaneSide | null;
	/** the move towards PostPin, if any */
	push: LaneOption | null;
	/** the move towards the program, if any */
	pull: LaneOption | null;
	/** changed on both sides since the last sync: the user picks the side that wins */
	conflict: boolean;
	/** the marker on the sides that have it, for the filter (see inScope) */
	sides: ScopeSide[];
	/** both sides' state; a staged move is only applied while it's unchanged */
	fingerprint: string;
}

export interface LanesPlan {
	hostName: string;
	frameRate: FrameRate | null;
	/** the program's timeline start, for the mini timeline */
	startFrame: number | null;
	rows: LaneRow[];
	/** things the user should know, e.g. a shifted export */
	notes: string[];
	/** the project's category colors ("#rrggbb") by lower-case name */
	categoryColors: Record<string, string>;
	push: PushPlan;
	pull: PullPlan;
}

/** Loads both sides (the program once) and lines them up */
export async function planLanes(context: SyncContext): Promise<LanesPlan> {
	return lanesFrom(await load(context));
}

export const rowMoves = (row: LaneRow) =>
	[row.push, row.pull].filter((o): o is LaneOption => o !== null);

/** Whether the row differs between the sides, i.e. offers a move */
export const isDifferent = (row: LaneRow) => row.push !== null || row.pull !== null;

export function lanesFrom(loaded: Loaded): LanesPlan {
	const push = classifyPush(loaded);
	const pull = classifyPull(loaded);
	const { pairs, nleOnly, serverOnly } = pairMarkers(loaded.nleMarkers, loaded.serverMarkers);
	const colors = categoryColors(loaded);
	const { palette } = loaded.capabilities;

	const serverOf = new Map(pairs.map((p) => [p.nle, p.server]));
	const nleKey = (m: NleMarker) =>
		serverOf.get(m)?.id ?? `nle:${m.nleId ?? `#${loaded.nleMarkers.indexOf(m)}`}`;

	// The moves of every marker, by its key
	const pushOf = new Map<string, LaneOption>();
	const pullOf = new Map<string, LaneOption>();
	const offer = (
		into: Map<string, LaneOption>,
		key: string,
		move: LaneMove,
		row: string,
		bulk: boolean,
	) => into.set(key, { move, key: row, bulk });
	push.create.forEach(({ nle }, i) => offer(pushOf, nleKey(nle), "toPP", rowKey("new", i), true));
	push.update.forEach(({ nle }, i) =>
		offer(pushOf, nleKey(nle), "toPP", rowKey("changed", i), true),
	);
	push.deletedInNle.forEach((m, i) => offer(pushOf, m.id, "delPP", rowKey("gone", i), false));
	push.deletedInPostPin.forEach((nle, i) =>
		offer(pushOf, nleKey(nle), "toPP", rowKey("back", i), false),
	);
	pull.add.forEach(({ server }, i) => offer(pullOf, server.id, "toNle", rowKey("new", i), true));
	pull.update.forEach(({ server }, i) =>
		offer(pullOf, server.id, "toNle", rowKey("changed", i), true),
	);
	pull.done.forEach(({ server }, i) => offer(pullOf, server.id, "outNle", rowKey("done", i), true));
	pull.deletedInPostPin.forEach(({ nle }, i) =>
		offer(pullOf, nleKey(nle), "delNle", rowKey("gone", i), false),
	);
	pull.deletedInNle.forEach((m, i) => offer(pullOf, m.id, "toNle", rowKey("back", i), false));

	const nleSide = (
		m: NleMarker,
		state: LaneState,
		synced: SyncState,
		changes: string[] = [],
	): LaneSide => ({
		id: m.nleId,
		state,
		name: synced.name,
		description: synced.description ?? "",
		frame: m.frame,
		categoryName: synced.categoryName,
		color: colorToHex(m.color, palette),
		resolved: synced.resolved,
		changes,
		replies: 0,
	});
	const serverSide = (
		m: ServerMarker,
		state: LaneState,
		synced: SyncState,
		changes: string[] = [],
	): LaneSide => ({
		id: state === "deleted" ? null : m.id,
		state,
		name: m.name,
		description: synced.description ?? "",
		frame: m.frame + loaded.frameOffset,
		categoryName: synced.categoryName,
		color: colors[synced.categoryName.toLowerCase()] ?? "#888888",
		resolved: synced.resolved,
		changes,
		replies: m.responses?.length ?? 0,
	});

	const rows: LaneRow[] = [];
	const add = (
		key: string,
		nle: LaneSide | null,
		pp: LaneSide | null,
		states: (SyncState | null)[],
		base: string | null,
		conflict = false,
	) => {
		const pushOption = pushOf.get(key) ?? null;
		const pullOption = pullOf.get(key) ?? null;
		rows.push({
			key,
			frame: nle?.frame ?? pp?.frame ?? 0,
			nle,
			pp,
			push: pushOption,
			pull: pullOption,
			conflict,
			sides: states
				.filter((s): s is SyncState => s !== null)
				.map(({ categoryName, resolved }) => ({ categoryName, resolved })),
			fingerprint: [
				...states.map((s) => (s ? syncHash(s) : "-")),
				base ?? "-",
				nle?.state ?? "-",
				pp?.state ?? "-",
				pushOption?.move ?? "-",
				pullOption?.move ?? "-",
			].join("|"),
		});
	};

	for (const { nle, server } of pairs) {
		const nleSynced = nleState(nle, loaded, server.duration);
		const serverSynced = serverState(server, loaded);
		const nleHash = syncHash(nleSynced);
		const serverHash = syncHash(serverSynced);
		const base = server.syncHash;
		const same = nleHash === serverHash;
		// Without a common base, a difference counts as a change on both sides
		const nleChanged = !same && (!base || nleHash !== base);
		const ppChanged = !same && (!base || serverHash !== base);
		add(
			server.id,
			nleSide(
				nle,
				nleChanged ? "changed" : "same",
				nleSynced,
				nleChanged ? describeChanges(serverSynced, nleSynced) : [],
			),
			serverSide(
				server,
				server.resolvedAt ? "done" : ppChanged ? "changed" : "same",
				serverSynced,
				ppChanged ? describeChanges(nleSynced, serverSynced) : [],
			),
			[nleSynced, serverSynced],
			base,
			nleChanged && ppChanged,
		);
	}

	const deletedInPostPin = new Set(pull.deletedInPostPin.map(({ nle }) => nle));
	const changedSince = new Set(push.create.map(({ nle }) => nle));
	for (const nle of nleOnly) {
		const synced = nleState(nle, loaded);
		if (deletedInPostPin.has(nle)) {
			// Its shadow in PostPin; changed in the program since, a push brings it back
			add(
				nleKey(nle),
				nleSide(nle, changedSince.has(nle) ? "changed" : "same", synced),
				{
					...nleSide(nle, "deleted", synced),
					id: null,
					color: colors[synced.categoryName.toLowerCase()] ?? colorToHex(nle.color, palette),
				},
				[synced],
				"deleted-in-postpin",
			);
		} else {
			add(nleKey(nle), nleSide(nle, "new", synced), null, [synced], null);
		}
	}

	const deletedInNle = new Set(push.deletedInNle);
	const addedAgain = new Set(pull.add.map(({ server }) => server));
	for (const server of serverOnly) {
		const synced = serverState(server, loaded);
		if (server.resolvedAt) {
			add(server.id, null, serverSide(server, "done", synced), [synced], server.syncHash);
		} else if (deletedInNle.has(server)) {
			// Its shadow in the program; changed in PostPin since, a pull adds it again
			add(
				server.id,
				serverSide(server, "deleted", synced),
				serverSide(server, addedAgain.has(server) ? "changed" : "same", synced),
				[synced],
				server.syncHash,
			);
		} else {
			add(server.id, null, serverSide(server, "new", synced), [synced], server.syncHash);
		}
	}

	rows.sort((a, b) => a.frame - b.frame || a.key.localeCompare(b.key));
	const notes = [
		loaded.frameOffset !== 0 &&
			"The export starts at another timecode than the timeline, the markers are shifted to match.",
	].filter((n): n is string => !!n);
	return {
		hostName: loaded.capabilities.hostName,
		frameRate: loaded.frameRate,
		startFrame: loaded.timeline.startFrame ?? null,
		rows,
		notes,
		categoryColors: colors,
		push,
		pull,
	};
}

// ─── Staging ─────────────────────────────────────────────────────────────────

/** A move the user staged, with the row's fingerprint at the time */
export interface StagedMove {
	key: string;
	move: LaneMove;
	fingerprint: string;
}

/**
 * Which lanes show: both, to sync them, or one alone, to read its markers (with their notes)
 */
export type LaneView = "both" | "nle" | "pp";

/**
 * The moves of a bulk action, for the rows in the filter:
 * send / get: the new and changed markers towards PostPin / the program ("Add & update")
 * matchPostPin / matchNle: everything that makes that side like the other one, deletions included
 */
export function bulkMoves(
	rows: LaneRow[],
	kind: "send" | "get" | "matchPostPin" | "matchNle",
	scope: SyncScope = ALL_MARKERS,
): StagedMove[] {
	return rows.flatMap((row) => {
		if (!inScope(row.sides, scope)) return [];
		const option = kind === "send" || kind === "matchPostPin" ? row.push : row.pull;
		if (!option || ((kind === "send" || kind === "get") && !option.bulk)) return [];
		return [{ key: row.key, move: option.move, fingerprint: row.fingerprint }];
	});
}

/**
 * The categories the rows' markers are in (on either side), with how many rows each. Rows with
 * only the sides that show, for one lane alone.
 */
export function laneCategories(rows: Pick<LaneRow, "sides">[]) {
	const byName = new Map<string, { name: string; rows: number }>();
	for (const row of rows) {
		const seen = new Set<string>();
		for (const { categoryName } of row.sides) {
			const key = categoryName.toLowerCase();
			if (seen.has(key)) continue;
			seen.add(key);
			const entry = byName.get(key) ?? { name: categoryName, rows: 0 };
			entry.rows++;
			byName.set(key, entry);
		}
	}
	return [...byName.values()].toSorted((a, b) => a.name.localeCompare(b.name));
}

// ─── Apply ───────────────────────────────────────────────────────────────────

export type LanesResult =
	| { status: "applied"; report: SyncReport }
	/** markers changed since they were staged: nothing was written, here's the fresh plan */
	| { status: "stale"; lanes: LanesPlan; changed: string[] };

/**
 * Applies the staged moves of both directions in one action. Loads both sides again first: when a
 * staged marker changed since (on either side), it writes nothing and hands back the fresh lanes.
 */
export async function applyLanes(context: SyncContext, staged: StagedMove[]): Promise<LanesResult> {
	const lanes = lanesFrom(await load(context));
	const byKey = new Map(lanes.rows.map((r) => [r.key, r]));
	const pushKeys = new Set<string>();
	const pullKeys = new Set<string>();
	const changed: string[] = [];
	for (const { key, move, fingerprint } of staged) {
		const row = byKey.get(key);
		const option = row && rowMoves(row).find((o) => o.move === move);
		if (!row || !option || row.fingerprint !== fingerprint) {
			changed.push(key);
			continue;
		}
		(option === row.push ? pushKeys : pullKeys).add(option.key);
	}
	if (changed.length > 0) return { status: "stale", lanes, changed };
	return { status: "applied", report: await applyBoth(context, lanes, pushKeys, pullKeys) };
}

async function applyBoth(
	context: SyncContext,
	lanes: LanesPlan,
	pushKeys: ReadonlySet<string>,
	pullKeys: ReadonlySet<string>,
): Promise<SyncReport> {
	const { client, projectId, timelineId, exportId } = context;
	const host = lanes.hostName;
	const hasPush = pushKeys.size > 0;
	const hasPull = pullKeys.size > 0;
	if (!hasPush && !hasPull)
		return { message: "Nothing to apply.", warnings: [], markerSetId: null };

	const pushed = selectPush(lanes.push, pushKeys);
	const pulled = selectPull(lanes.pull, pullKeys);
	const nleSummary = hasPull
		? pullSummary(pulled.plan, pulled.toRemove, pulled.takeOut)
		: { added: 0, updated: 0, removed: 0 };
	const warnings: string[] = [];

	// One backup of both sides before anything changes: the push's (the server takes PostPin's
	// markers in the same transaction), with what changes in the program too
	let markerSetId: string;
	let closed: { id: string; nleId: string; syncHash: string }[] = [];
	if (hasPush) {
		const { upserts, closing } = await pushUpserts(client, projectId, pushed.plan);
		const nle = { ...nleSummary, removed: nleSummary.removed + closing.length };
		const { data } = await syncMarkers({
			client,
			path: { projectId, timelineId, exportId },
			body: {
				nleTimelineId: lanes.push.timeline.id,
				nleTimelineName: lanes.push.timeline.name,
				hostName: host,
				nleMarkers: toSnapshot(lanes.push.nleMarkers),
				upserts,
				deleteIds: pushed.deleteIds,
				summary: {
					postpin: pushSummary(pushed.plan, pushed.deleteIds),
					...(changedAny(nle) && { nle }),
				},
			},
			throwOnError: true,
		});
		markerSetId = data.markerSetId;
		closed = closedIds(closing, upserts, data.markers);
	} else {
		({
			data: { id: markerSetId },
		} = await createMarkerSet({
			client,
			path: { projectId, timelineId },
			body: {
				action: "PULL",
				exportId,
				nleTimelineId: lanes.pull.timeline.id,
				nleTimelineName: lanes.pull.timeline.name,
				hostName: host,
				nleMarkers: toSnapshot(lanes.pull.nleMarkers),
				summary: { nle: nleSummary },
			},
			throwOnError: true,
		}));
	}

	let nleDone = { added: 0, updated: 0, removed: 0, takenOut: 0 };
	if (hasPull) {
		// The pull's links must not undo what the push just wrote
		const touched = new Set([
			...pushed.plan.update.map(({ server }) => server.id),
			...pushed.deleteIds,
		]);
		const plan = {
			...pulled.plan,
			link: pulled.plan.link.filter((l) => !touched.has(l.server.id)),
		};
		const result = await writeToNle(
			context,
			markerSetId,
			plan,
			pulled.toRemove,
			pulled.takeOut,
			closed,
		);
		nleDone = {
			...result.written,
			removed: result.removed.removed,
			takenOut: result.removed.takenOut + result.closedOut,
		};
		if (result.failures.length) {
			warnings.push(
				`${count(result.failures.length, "marker")} couldn't be written to ${host}:`,
				...describeFailures(result.failures),
			);
		}
		warnings.push(...result.warnings);
	} else if (closed.length > 0) {
		const takenOut = await takeOutDone(context, lanes.push, markerSetId, closed);
		nleDone.takenOut = takenOut.count;
		if (takenOut.error) warnings.push(takenOut.error);
	}

	const changes = (side: string, parts: (string | false | 0)[]) => {
		const list = parts.filter(Boolean);
		return list.length ? `${side}: ${list.join(", ")}` : null;
	};
	const summary = [
		hasPush &&
			changes("PostPin", [
				pushed.plan.create.length && `${pushed.plan.create.length} new`,
				pushed.plan.update.length && `${pushed.plan.update.length} updated`,
				pushed.deleteIds.length && `${pushed.deleteIds.length} deleted`,
			]),
		changes(host, [
			nleDone.added && `${nleDone.added} new`,
			nleDone.updated && `${nleDone.updated} updated`,
			nleDone.removed && `${nleDone.removed} deleted`,
			nleDone.takenOut && `${nleDone.takenOut} done taken out`,
		]),
	].filter(Boolean);
	return {
		message: summary.length ? `Synced. ${summary.join(" · ")}.` : `Nothing could be written.`,
		warnings,
		markerSetId,
	};
}

/**
 * Closes a PostPin marker as done, or opens it again, like ticking it off in the browser. Its link
 * to the program stays: the lanes then offer to take it out of the program (or bring it back).
 */
export async function setMarkerDone(
	{ client, projectId, timelineId, exportId }: SyncContext,
	markerId: string,
	done: boolean,
) {
	const { error, response } = await resolveMarkers({
		client,
		path: { projectId, timelineId, exportId },
		body: { ids: [markerId], resolved: done },
	});
	if (response?.status === 404) {
		throw new Error(
			"PostPin didn't find this marker. It may be deleted, or your PostPin server needs an " +
				"update to tick off markers from the plugin.",
		);
	}
	if (error) throw error;
}
