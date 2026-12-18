import {
	createCategory,
	createMarkerSet,
	getCategories,
	getDeletedMarkers,
	getMarkerOrigin,
	getMarkers,
	linkMarkers,
	syncMarkers,
	type Category,
	type DeletedMarker,
	type MarkerWithResponses,
	type SyncMarker,
} from "@postpin-io/api-client-ts";
import type { Client } from "@postpin-io/api-client-ts/client";
import type { NleMarkerSnapshotEntry } from "@postpin-io/shared/logic/marker-sets";
import type { FrameRate } from "@postpin-io/shared/types/TimelineSnapshot";

import type {
	Capabilities,
	ColorPalette,
	NewCategory,
	NleBridge,
	NleMarker,
	TimelineInfo,
} from "./bridge";
import { parseMarkerTags, withMarkerTags } from "./categoryTag";
import { closestColor, colorToHex, DEFAULT_MARKER_HEX } from "./colors";
import { parsePostPinData, stringifyPostPinData } from "./customData";
import { expectOpenTimeline, type ExpectedTimeline } from "./openTimeline";
import { editorChanges, saveEditorChanges } from "./recordChanges";
import { syncHash, type SyncState } from "./syncHash";

// Syncing runs in four steps: plan (load both sides and compare them with the state of the last
// sync), backup (a marker set on the server), apply (write only what changed) and link (tell
// PostPin which NLE marker each PostPin marker now is).
//
// Every marker has a common base: the hash of the state both sides agreed on at the last sync
// (Marker.syncHash). Comparing each side with it tells who changed a marker since:
// - only the source side changed it: the change is synced
// - only the target side changed it: the target keeps its change
// - both changed it (a conflict): the side the action comes from wins
// Deletions follow the same rule, but deleting on the target side always needs the user's yes:
// plans list those candidates, and apply takes the answer.
//
// Done markers stay in PostPin only: the NLE shows what's open. A pull leaves out the markers
// closed in PostPin and takes the ones it has out of the NLE, a push takes out the markers it
// closes ("#Done" typed in the NLE). Taken out, a marker loses its link to the NLE; opened again in
// PostPin, the next pull brings it back. A done marker missing from the NLE is never "deleted
// there".

export interface SyncContext {
	nle: NleBridge;
	client: Client;
	projectId: string;
	timelineId: string;
	exportId: string;
	/** the program's timeline the export was chosen for: another one open stops it, see openTimeline.ts */
	expectedNleTimeline?: ExpectedTimeline;
}

export type ServerMarker = MarkerWithResponses;

export interface Loaded {
	capabilities: Capabilities;
	timeline: TimelineInfo;
	/** NLE frame minus PostPin frame, see frameOffset */
	frameOffset: number;
	/** the export's, for timecodes; null when unknown */
	frameRate: FrameRate | null;
	nleMarkers: NleMarker[];
	serverMarkers: ServerMarker[];
	deleted: DeletedMarker[];
	categories: Category[];
}

export interface Pair {
	nle: NleMarker;
	server: ServerMarker;
}

export interface PushPlan extends Loaded {
	create: { nle: NleMarker; state: NleState }[];
	update: (Pair & { state: NleState; conflict: boolean })[];
	/** unchanged, or changed in PostPin only: only the link to the NLE marker is refreshed */
	link: (Pair & { syncHash: string | null })[];
	/** changed in PostPin since the last sync and not in the NLE: PostPin keeps its version */
	keptInPostPin: Pair[];
	/** deleted in PostPin, unchanged in the NLE since: not pushed back */
	deletedInPostPin: NleMarker[];
	/** synced with this NLE timeline before and gone from it: delete in PostPin too? (open only) */
	deletedInNle: ServerMarker[];
}

export interface PullPlan extends Loaded {
	add: { server: ServerMarker; marker: NleMarker }[];
	update: (Pair & { marker: NleMarker; conflict: boolean })[];
	/** unchanged, or changed in the NLE only: only the link is refreshed */
	link: (Pair & { syncHash: string | null })[];
	/** changed in the NLE since the last sync and not in PostPin: the NLE keeps its version */
	keptInNle: Pair[];
	/** deleted in the NLE, unchanged in PostPin since: not added again */
	deletedInNle: ServerMarker[];
	/** deleted in PostPin and still in the NLE: delete in the NLE too? */
	deletedInPostPin: { deleted: DeletedMarker; nle: NleMarker }[];
	/** closed in PostPin and still in the NLE: taken out of it */
	done: Pair[];
	/** closed in PostPin and not in the NLE: they stay out */
	doneLeftOut: ServerMarker[];
}

export interface SyncReport {
	message: string;
	/** things the user should know, e.g. markers that couldn't be written */
	warnings: string[];
	/** the backup taken before the action, null when there was nothing to do */
	markerSetId: string | null;
}

// ─── Loading and mapping ─────────────────────────────────────────────────────

/** Both sides and what's needed to compare them; reads the NLE once */
export async function load({
	nle,
	client,
	projectId,
	timelineId,
	exportId,
	expectedNleTimeline,
}: SyncContext): Promise<Loaded> {
	const path = { projectId, timelineId, exportId };
	const [nleMarkers, capabilities, timeline, server, deleted, categories, origin] =
		await Promise.all([
			nle.getMarkers(),
			nle.getCapabilities(),
			nle.getTimelineInfo(),
			getMarkers({ client, path, throwOnError: true }),
			getDeletedMarkers({ client, path, throwOnError: true }),
			getCategories({ client, path: { projectId }, throwOnError: true }),
			getMarkerOrigin({ client, path, throwOnError: true }),
		]);
	if (!timeline) throw new Error(`No timeline open in ${capabilities.hostName}`);
	expectOpenTimeline(timeline, expectedNleTimeline, capabilities.hostName);
	return {
		capabilities,
		timeline,
		frameOffset: frameOffset(timeline, origin.data),
		frameRate: origin.data.frameRate,
		nleMarkers,
		serverMarkers: server.data,
		deleted: deleted.data,
		categories: categories.data,
	};
}

/**
 * How far the NLE's frames are from PostPin's. Exports rendered by a plugin share the NLE timeline's
 * frames (a Pro Tools export of a selection starts later on purpose, its markers still count from
 * the session start). An export uploaded in the browser starts where the uploader said, often
 * 00:00:00:00 while the timeline starts at 01:00:00:00: its frames are shifted by the difference.
 */
export function frameOffset(
	timeline: Pick<TimelineInfo, "startFrame">,
	origin: { startFrameIndex: number | null; webUpload: boolean },
) {
	if (!origin.webUpload || origin.startFrameIndex === null) return 0;
	if (timeline.startFrame === undefined) return 0;
	return timeline.startFrame - origin.startFrameIndex;
}

export interface NleState extends SyncState {
	/** the category's name as the project spells it, or a new one's */
	categoryName: string;
	/** the NLE's color, for a new category */
	color: string;
}

function findCategory(categories: Category[], name: string) {
	const lower = name.toLowerCase();
	return categories.find((c) => c.name.toLowerCase() === lower);
}

/**
 * An NLE marker in PostPin's terms: its "#Category" tag, else a category named after its color,
 * and closed when it carries "#Done"
 */
export function nleState(m: NleMarker, loaded: Loaded, fallbackDuration = 0): NleState {
	const { hostName, palette } = loaded.capabilities;
	const parsed = parseMarkerTags(
		m.description,
		loaded.categories.map((c) => c.name),
	);
	const name = parsed.categoryName ?? colorCategoryName(hostName, m.color, palette);
	return {
		name: m.title,
		description: parsed.description,
		frame: m.frame - loaded.frameOffset,
		duration: m.duration ?? fallbackDuration,
		categoryName: findCategory(loaded.categories, name)?.name ?? name,
		color: m.color,
		resolved: parsed.resolved,
	};
}

export function serverState(m: ServerMarker, loaded: Loaded): SyncState {
	return {
		name: m.name,
		description: m.description,
		frame: m.frame,
		duration: m.duration,
		categoryName: loaded.categories.find((c) => c.id === m.categoryId)?.name ?? "",
		resolved: !!m.resolvedAt,
	};
}

/**
 * A PostPin marker as the NLE gets it: category as "#Category" tag and the nearest color, "#Done"
 * when it's closed. A category named after one of the host's colors ("Resolve Blue", "Baselight
 * VFX") gets that very color, whatever its color in PostPin, and needs no tag.
 */
function toNleMarker(m: ServerMarker, nleId: string | null, loaded: Loaded): NleMarker {
	const { hostName, palette } = loaded.capabilities;
	const category = loaded.categories.find((c) => c.id === m.categoryId);
	const color =
		(category && hostColorOf(category.name, hostName, palette)) ??
		closestColor(category?.color ?? DEFAULT_MARKER_HEX, palette);
	// Categories named after the color need no tag, the color says it already
	const needsTag =
		category &&
		category.name.toLowerCase() !== colorCategoryName(hostName, color, palette).toLowerCase();
	return {
		nleId,
		title: m.name,
		description: withMarkerTags(needsTag ? category.name : null, !!m.resolvedAt, m.description),
		frame: m.frame + loaded.frameOffset,
		duration: m.duration,
		color,
		customData: stringifyPostPinData({ id: m.id }),
	};
}

// The PostPin id a marker pulled from PostPin keeps in its custom data
function postpinIdOf(marker: NleMarker) {
	const id = parsePostPinData(marker.customData)?.id;
	return typeof id === "string" ? id : null;
}

// The category a marker without "#Category" tag lands in: the host and color, e.g. "Resolve Blue"
function colorCategoryName(hostName: string, color: string, palette: ColorPalette) {
	const colorName =
		palette === "rgb" ? color : (palette.find((c) => c.id === color)?.name ?? color);
	return `${hostName} ${colorName}`;
}

/** "VFX" for the category "Baselight VFX" in Baselight, null when it isn't named after the host */
function hostColorName(categoryName: string, hostName: string) {
	const prefix = `${hostName} `.toLowerCase();
	if (!categoryName.toLowerCase().startsWith(prefix)) return null;
	return categoryName.slice(prefix.length).trim() || null;
}

/** The palette id a category named after a host color stands for, null when there's none */
function hostColorOf(categoryName: string, hostName: string, palette: ColorPalette) {
	const colorName = hostColorName(categoryName, hostName)?.toLowerCase();
	// Any-color hosts name their categories by hex, the nearest color is that one already
	if (!colorName || palette === "rgb") return null;
	return palette.find((c) => (c.name ?? c.id).toLowerCase() === colorName)?.id ?? null;
}

/**
 * The categories the host lacks for these markers: PostPin categories named after the host and a
 * category it doesn't have ("Baselight VFX" without "VFX" in Baselight), once each
 */
function missingHostCategories(servers: ServerMarker[], loaded: Loaded): NewCategory[] {
	const { hostName, palette } = loaded.capabilities;
	const missing = new Map<string, NewCategory>();
	for (const server of servers) {
		const category = loaded.categories.find((c) => c.id === server.categoryId);
		const name = category && hostColorName(category.name, hostName);
		if (!category || !name || hostColorOf(category.name, hostName, palette)) continue;
		missing.set(name.toLowerCase(), { name, hex: category.color });
	}
	return [...missing.values()];
}

/**
 * Pairs NLE markers with PostPin markers: by the PostPin id in the custom data (markers pulled
 * before), else by the NLE id PostPin knows. Each marker pairs once at most.
 */
export function pairMarkers(nleMarkers: NleMarker[], serverMarkers: ServerMarker[]) {
	const byId = new Map(serverMarkers.map((m) => [m.id, m]));
	const byNleId = new Map(serverMarkers.flatMap((m) => (m.nleId ? [[m.nleId, m]] : [])));
	const used = new Set<ServerMarker>();
	const pairs: Pair[] = [];
	const nleOnly: NleMarker[] = [];

	const take = (server: ServerMarker | undefined) =>
		server && !used.has(server) ? (used.add(server), server) : undefined;
	// Ids first for all markers, so a stale NLE id can't take a marker another one owns by id
	const firstPass = nleMarkers.map((nle) => {
		const id = postpinIdOf(nle);
		return take(id ? byId.get(id) : undefined);
	});
	nleMarkers.forEach((nle, i) => {
		const server = firstPass[i] ?? take(nle.nleId ? byNleId.get(nle.nleId) : undefined);
		if (server) pairs.push({ nle, server });
		else nleOnly.push(nle);
	});
	const serverOnly = serverMarkers.filter((m) => !used.has(m));
	return { pairs, nleOnly, serverOnly };
}

function findDeleted(deleted: DeletedMarker[], nle: NleMarker) {
	const id = postpinIdOf(nle);
	return deleted.find((d) => (id && d.markerId === id) || (nle.nleId && d.nleId === nle.nleId));
}

/** The NLE's markers for a backup, without anything the API doesn't take */
export function toSnapshot(markers: NleMarker[]): NleMarkerSnapshotEntry[] {
	return markers.map(({ nleId, title, description, frame, duration, color, customData }) => ({
		nleId,
		title,
		description,
		frame,
		...(duration !== undefined && { duration }),
		color,
		customData,
	}));
}

export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export const withNote = (message: string, note: string | null) =>
	note ? `${message} ${note}` : message;

// ─── Push: NLE → PostPin ─────────────────────────────────────────────────────

export async function planPush(context: SyncContext): Promise<PushPlan> {
	return classifyPush(await load(context));
}

/** What a push would do with the loaded markers, see planPush */
export function classifyPush(loaded: Loaded): PushPlan {
	const { pairs, nleOnly, serverOnly } = pairMarkers(loaded.nleMarkers, loaded.serverMarkers);
	const plan: PushPlan = {
		...loaded,
		create: [],
		update: [],
		link: [],
		keptInPostPin: [],
		deletedInPostPin: [],
		deletedInNle: [],
	};

	for (const { nle, server } of pairs) {
		const state = nleState(nle, loaded, server.duration);
		const nleHash = syncHash(state);
		const serverHash = syncHash(serverState(server, loaded));
		const base = server.syncHash;
		const linked = server.nleId === nle.nleId && server.nleTimelineId === loaded.timeline.id;
		if (nleHash === serverHash) {
			if (!linked || base !== nleHash) plan.link.push({ nle, server, syncHash: nleHash });
		} else if (base && nleHash === base) {
			plan.keptInPostPin.push({ nle, server });
			if (!linked) plan.link.push({ nle, server, syncHash: base });
		} else {
			plan.update.push({ nle, server, state, conflict: !!base && serverHash !== base });
		}
	}

	for (const nle of nleOnly) {
		const state = nleState(nle, loaded);
		const deleted = findDeleted(loaded.deleted, nle);
		// Deleted in PostPin: stays deleted unless the NLE changed the marker since
		if (deleted && (deleted.syncHash === null || deleted.syncHash === syncHash(state))) {
			plan.deletedInPostPin.push(nle);
		} else {
			plan.create.push({ nle, state });
		}
	}

	// Only markers synced with this very NLE timeline can have been deleted in it. Done markers
	// aren't in the NLE on purpose (see takeOutDone).
	plan.deletedInNle = serverOnly.filter(
		(m) => m.nleId && m.nleTimelineId === loaded.timeline.id && !m.resolvedAt,
	);
	return plan;
}

export const pushHasWork = (plan: PushPlan) =>
	plan.create.length + plan.update.length + plan.link.length + plan.deletedInNle.length > 0;

/**
 * Writes the plan into PostPin, after a backup of both sides. selected: the preview's rows the user
 * kept (DiffRow.key), see previewPush; new and changed markers not in it are skipped, markers gone
 * from the NLE in it are deleted in PostPin, markers deleted in PostPin in it come back.
 * previewed: the preview showed what's not done, so the report leaves that out.
 */
export async function applyPush(
	context: SyncContext,
	fullPlan: PushPlan,
	{ selected: chosen, previewed = false, scope = ALL_MARKERS }: SyncChoices,
): Promise<SyncReport> {
	const { plan, deleteIds, note } = selectPush(fullPlan, chosen, scope);
	const { client, projectId, timelineId, exportId } = context;
	const { upserts, closing } = await pushUpserts(client, projectId, plan);

	if (upserts.length === 0 && deleteIds.length === 0) {
		return { ...pushReport(plan, 0, 0, previewed, note), markerSetId: null };
	}
	const { data } = await syncMarkers({
		client,
		path: { projectId, timelineId, exportId },
		body: {
			nleTimelineId: plan.timeline.id,
			nleTimelineName: plan.timeline.name,
			hostName: plan.capabilities.hostName,
			nleMarkers: toSnapshot(plan.nleMarkers),
			upserts,
			deleteIds,
			summary: {
				postpin: pushSummary(plan, deleteIds),
				// The backup holds the NLE's markers, so an undo brings the taken out ones back
				...(closing.length > 0 && {
					nle: { added: 0, updated: 0, removed: closing.length },
				}),
			},
		},
		throwOnError: true,
	});
	const takenOut = await takeOutDone(
		context,
		plan,
		data.markerSetId,
		closedIds(closing, upserts, data.markers),
	);
	const report = pushReport(plan, deleteIds.length, takenOut.count, previewed, note);
	if (takenOut.error) report.warnings.push(takenOut.error);
	return { ...report, markerSetId: data.markerSetId };
}

export const pushSummary = (plan: PushPlan, deleteIds: string[]) => ({
	added: plan.create.length,
	updated: plan.update.length,
	removed: deleteIds.length,
});

/** The markers a push closed with their PostPin ids, new ones from the server's answer */
export function closedIds(
	closing: Closing[],
	upserts: SyncMarker[],
	written: { id: string }[],
): { id: string; nleId: string; syncHash: string }[] {
	return closing.flatMap(({ index, nleId, syncHash }) => {
		const id = upserts[index]?.id ?? written[index]?.id;
		return id ? [{ id, nleId, syncHash }] : [];
	});
}

/** A marker a push closes ("#Done" in the NLE), by its upsert: it leaves the NLE afterwards */
export interface Closing {
	index: number;
	nleId: string;
	syncHash: string;
}

/**
 * The push plan with only the chosen rows (DiffRow.key, see previewPush) in the filter: new and
 * changed markers not in it are skipped, markers gone from the NLE in it are deleted in PostPin
 * (deleteIds), markers deleted in PostPin in it come back.
 */
export function selectPush(
	fullPlan: PushPlan,
	chosen: ReadonlySet<string>,
	scope: SyncScope = ALL_MARKERS,
): { plan: PushPlan; deleteIds: string[]; note: string | null } {
	const preview = previewPush(fullPlan);
	const selected = scopedSelection(preview, chosen, scope);
	const pick = <T>(items: T[], prefix: RowPrefix) =>
		items.filter((_, i) => selected.has(rowKey(prefix, i)));
	const plan: PushPlan = {
		...fullPlan,
		create: [
			...pick(fullPlan.create, "new"),
			...pick(fullPlan.deletedInPostPin, "back").map((nle) => ({
				nle,
				state: nleState(nle, fullPlan),
			})),
		],
		update: pick(fullPlan.update, "changed"),
		// Below only what's in the filter: links aren't refreshed and nothing is warned about outside it
		link: fullPlan.link.filter((p) => inScope(pairSides(p, fullPlan), scope)),
		keptInPostPin: fullPlan.keptInPostPin.filter((p) => inScope(pairSides(p, fullPlan), scope)),
		deletedInPostPin: fullPlan.deletedInPostPin.filter(
			(nle, i) => !selected.has(rowKey("back", i)) && inScope([nleState(nle, fullPlan)], scope),
		),
		deletedInNle: fullPlan.deletedInNle.filter((m) => inScope([serverState(m, fullPlan)], scope)),
	};
	return {
		plan,
		deleteIds: pick(fullPlan.deletedInNle, "gone").map((m) => m.id),
		note: outsideNote(preview, scope),
	};
}

/**
 * The upserts of a push: its new and changed markers, and the links to refresh. Creates the
 * categories they need.
 */
export async function pushUpserts(client: Client, projectId: string, plan: PushPlan) {
	const categoryIdOf = categoryResolver(client, projectId, plan);
	const upserts: SyncMarker[] = [];
	// The markers this push closes, by their upsert: they leave the NLE afterwards
	const closing: Closing[] = [];
	const upsert = async (nle: NleMarker, state: NleState, id: string | null) => {
		if (state.resolved && nle.nleId) {
			closing.push({ index: upserts.length, nleId: nle.nleId, syncHash: syncHash(state) });
		}
		upserts.push(await nleUpsert(nle, state, id, await categoryIdOf(state)));
	};
	for (const { nle, state } of plan.create) await upsert(nle, state, null);
	for (const { nle, server, state } of plan.update) await upsert(nle, state, server.id);
	for (const { nle, server, syncHash } of plan.link) {
		upserts.push({
			id: server.id,
			nleId: nle.nleId,
			name: server.name,
			description: server.description,
			frame: server.frame,
			duration: server.duration,
			categoryId: server.categoryId,
			syncHash,
		});
	}
	return { upserts, closing };
}

/**
 * Takes markers a push closed out of the NLE and unlinks them, so PostPin no longer counts them as
 * in the NLE timeline. When the NLE can't remove them they stay linked: the next pull offers it again.
 */
export async function takeOutDone(
	context: SyncContext,
	plan: Loaded,
	markerSetId: string,
	done: { id: string; nleId: string; syncHash: string }[],
): Promise<{ count: number; error: string | null }> {
	if (done.length === 0) return { count: 0, error: null };
	const { nle, client, projectId, timelineId, exportId } = context;
	try {
		await nle.removeMarkers(done.map((d) => d.nleId));
	} catch (err) {
		const reason = err instanceof Error ? err.message : String(err);
		return { count: 0, error: `The closed markers couldn't be taken out: ${reason}` };
	}
	const warning = await saveEditorChanges(
		context,
		markerSetId,
		editorChanges(
			plan.nleMarkers,
			[],
			done.map((d) => d.nleId),
		),
	);
	await linkMarkers({
		client,
		path: { projectId, timelineId, exportId },
		body: {
			nleTimelineId: plan.timeline.id,
			links: done.map(({ id, syncHash }) => ({ id, nleId: null, syncHash })),
			forgetDeleted: [],
		},
		throwOnError: true,
	});
	return { count: done.length, error: warning };
}

async function nleUpsert(
	nle: NleMarker,
	state: NleState,
	id: string | null,
	categoryId: string,
): Promise<SyncMarker> {
	return {
		...(id && { id }),
		nleId: nle.nleId,
		name: state.name,
		description: state.description,
		frame: state.frame,
		// left out: PostPin keeps its own
		...(nle.duration !== undefined && { duration: nle.duration }),
		categoryId,
		resolved: state.resolved,
		syncHash: syncHash(state),
	};
}

// Finds the category by name (without case), creating missing ones once with the marker's color
function categoryResolver(client: Client, projectId: string, plan: Loaded) {
	const { palette } = plan.capabilities;
	return async (state: NleState) => {
		const existing = findCategory(plan.categories, state.categoryName);
		if (existing) return existing.id;
		const { data, error, response } = await createCategory({
			client,
			body: { name: state.categoryName, color: colorToHex(state.color, palette) },
			path: { projectId },
		});
		if (data) {
			plan.categories.push(data);
			return data.id;
		}
		// Someone else created it meanwhile
		if (response?.status === 409) {
			const { data: categories } = await getCategories({
				client,
				path: { projectId },
				throwOnError: true,
			});
			plan.categories.splice(0, plan.categories.length, ...categories);
			const created = findCategory(plan.categories, state.categoryName);
			if (created) return created.id;
		}
		throw error ?? new Error(`Couldn't create the category "${state.categoryName}"`);
	};
}

/** What the user picks in the preview, see applyPush and applyPull */
export interface SyncChoices {
	/** keys of the preview rows to apply (DiffRow.key) */
	selected: ReadonlySet<string>;
	previewed?: boolean;
	/** the preview's filter: nothing outside it is written, linked, deleted or warned about */
	scope?: SyncScope;
}

// ─── Filter: which markers a sync touches ────────────────────────────────────

/**
 * Restricts a sync to some markers. The plan is always made over all markers (pairing needs both
 * sides complete, else a marker left out would look deleted or new on the other side); the filter
 * only decides afterwards what's applied. Markers outside it keep their sync state, so a later
 * sync without filter carries on as usual.
 */
export interface SyncScope {
	/** category names in lower case, null for all */
	categories: ReadonlySet<string> | null;
	/** open or closed (#Done) markers only, null for both */
	status: "open" | "resolved" | null;
}

export const ALL_MARKERS: SyncScope = { categories: null, status: null };

export const isFiltered = (scope: SyncScope) => scope.categories !== null || scope.status !== null;

/** A marker as one side has it, for the filter */
export type ScopeSide = Pick<SyncState, "categoryName" | "resolved">;

const sideInScope = (side: ScopeSide, scope: SyncScope) =>
	(!scope.categories || scope.categories.has(side.categoryName.toLowerCase())) &&
	(!scope.status || side.resolved === (scope.status === "resolved"));

/**
 * Whether a marker is in the filter: when it is on at least one side. A marker moved from "VFX"
 * to "Sound" in the NLE is still synced with the filter "VFX", else PostPin would never learn
 * that it left; the same for a marker closed on one side only.
 */
export const inScope = (sides: ScopeSide[], scope: SyncScope) =>
	sides.some((side) => sideInScope(side, scope));

const pairSides = ({ nle, server }: Pair, loaded: Loaded): ScopeSide[] => [
	nleState(nle, loaded, server.duration),
	serverState(server, loaded),
];

/** selected without the rows outside the filter */
function scopedSelection(preview: SyncPreview, selected: ReadonlySet<string>, scope: SyncScope) {
	const allowed = new Set(
		allRows(preview).flatMap((r) => (inScope(r.sides, scope) ? [r.key] : [])),
	);
	return new Set([...selected].filter((key) => allowed.has(key)));
}

/**
 * The report's note about new and changed markers the filter left out, null without. Information,
 * no warning: the user chose the filter.
 */
function outsideNote(preview: SyncPreview, scope: SyncScope) {
	if (!isFiltered(scope)) return null;
	const outside = preview.rows.filter((r) => !inScope(r.sides, scope)).length;
	if (!outside) return null;
	return `${outside} left out by the filter.`;
}

/** The categories a preview's markers are in (on either side), with how many rows each */
export function previewCategories(preview: SyncPreview) {
	const byName = new Map<string, { name: string; rows: number }>();
	for (const row of allRows(preview)) {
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

// A preview row's key names the plan list and the index in it
export type RowPrefix = "new" | "changed" | "gone" | "back" | "done";
export const rowKey = (prefix: RowPrefix, index: number) => `${prefix}:${index}`;

// previewed: the preview showed what's kept or left out, the report only says what happened.
// outside: the note about markers the filter left out, see outsideNote
// takenOut: markers the push closed and took out of the NLE
function pushReport(
	plan: PushPlan,
	deleted: number,
	takenOut: number,
	previewed: boolean,
	outside: string | null = null,
): Omit<SyncReport, "markerSetId"> {
	const host = plan.capabilities.hostName;
	const changes = [
		plan.create.length && `${plan.create.length} new`,
		plan.update.length && `${plan.update.length} updated`,
		deleted && `${deleted} deleted`,
	].filter(Boolean);
	const warnings: string[] = [];
	const message = withNote(
		withNote(
			changes.length ? `Synced to PostPin: ${changes.join(", ")}.` : "Nothing to sync.",
			takenOut ? `${count(takenOut, "done marker")} taken out of ${host}.` : null,
		),
		outside,
	);
	if (previewed) return { message, warnings };
	const conflicts = plan.update.filter((u) => u.conflict).length;
	if (conflicts) {
		warnings.push(
			`${count(conflicts, "marker")} changed in PostPin and in ${host}: ${host}'s version won. ` +
				"Undo it in the history if that was wrong.",
		);
	}
	if (plan.keptInPostPin.length) {
		warnings.push(
			`${count(plan.keptInPostPin.length, "marker")} changed in PostPin since the last sync ` +
				`kept PostPin's version. Sync from PostPin to get ${plan.keptInPostPin.length === 1 ? "it" : "them"}.`,
		);
	}
	if (plan.deletedInPostPin.length) {
		warnings.push(
			`${count(plan.deletedInPostPin.length, "marker")} deleted in PostPin ` +
				`${plan.deletedInPostPin.length === 1 ? "wasn't" : "weren't"} synced back. ` +
				`Sync from PostPin to remove ${plan.deletedInPostPin.length === 1 ? "it" : "them"} from ${host}.`,
		);
	}
	const kept = plan.deletedInNle.length - deleted;
	if (kept > 0) {
		warnings.push(
			`${count(kept, "marker")} deleted in ${host} ${kept === 1 ? "stays" : "stay"} in PostPin.`,
		);
	}
	return { message, warnings };
}

// ─── Pull: PostPin → NLE ─────────────────────────────────────────────────────

export async function planPull(context: SyncContext): Promise<PullPlan> {
	return classifyPull(await load(context));
}

/** What a pull would do with the loaded markers, see planPull */
export function classifyPull(loaded: Loaded): PullPlan {
	const { pairs, nleOnly, serverOnly } = pairMarkers(loaded.nleMarkers, loaded.serverMarkers);
	const plan: PullPlan = {
		...loaded,
		add: [],
		update: [],
		link: [],
		keptInNle: [],
		deletedInNle: [],
		deletedInPostPin: [],
		done: [],
		doneLeftOut: [],
	};

	for (const { nle, server } of pairs) {
		const nleHash = syncHash(nleState(nle, loaded, server.duration));
		const serverHash = syncHash(serverState(server, loaded));
		const base = server.syncHash;
		const linked = server.nleId === nle.nleId && server.nleTimelineId === loaded.timeline.id;
		if (base && serverHash === base && nleHash !== serverHash) {
			// Changed in the NLE only, also a done marker: a push takes that change over first
			plan.keptInNle.push({ nle, server });
			if (!linked) plan.link.push({ nle, server, syncHash: base });
		} else if (server.resolvedAt) {
			plan.done.push({ nle, server });
		} else if (nleHash === serverHash) {
			if (!linked || base !== serverHash) plan.link.push({ nle, server, syncHash: serverHash });
		} else {
			plan.update.push({
				nle,
				server,
				marker: toNleMarker(server, nle.nleId, loaded),
				conflict: !!base && nleHash !== base,
			});
		}
	}

	for (const server of serverOnly) {
		if (server.resolvedAt) {
			plan.doneLeftOut.push(server);
			continue;
		}
		const syncedHere = server.nleId && server.nleTimelineId === loaded.timeline.id;
		const unchanged = server.syncHash && syncHash(serverState(server, loaded)) === server.syncHash;
		// Deleted in the NLE: stays deleted unless PostPin changed the marker since
		if (syncedHere && unchanged) plan.deletedInNle.push(server);
		else plan.add.push({ server, marker: toNleMarker(server, null, loaded) });
	}

	for (const nle of nleOnly) {
		const deleted = findDeleted(loaded.deleted, nle);
		if (deleted) plan.deletedInPostPin.push({ deleted, nle });
	}
	return plan;
}

export const pullHasWork = (plan: PullPlan) =>
	plan.add.length +
		plan.update.length +
		plan.link.length +
		plan.deletedInPostPin.length +
		plan.done.length >
	0;

/**
 * Writes the plan into the NLE, after a backup of both sides, and links the written markers.
 * selected: the preview's rows the user kept, see previewPull; new and changed markers not in it
 * are skipped, markers deleted in PostPin in it are deleted in the NLE, markers deleted in the NLE
 * in it come back, done markers in it are taken out of the NLE and unlinked. previewed: see
 * applyPush.
 */
export async function applyPull(
	context: SyncContext,
	fullPlan: PullPlan,
	{ selected: chosen, previewed = false, scope = ALL_MARKERS }: SyncChoices,
): Promise<SyncReport> {
	const { plan, toRemove, takeOut, note } = selectPull(fullPlan, chosen, scope);
	const { client, projectId, timelineId, exportId } = context;
	const writes = plan.add.length + plan.update.length;
	if (writes === 0 && toRemove.length === 0 && takeOut.length === 0 && plan.link.length === 0) {
		return {
			...pullReport(
				plan,
				{ added: 0, updated: 0 },
				[],
				{ removed: 0, takenOut: 0 },
				previewed,
				note,
			),
			markerSetId: null,
		};
	}

	let markerSetId: string | null = null;
	if (writes > 0 || toRemove.length > 0 || takeOut.length > 0) {
		({
			data: { id: markerSetId },
		} = await createMarkerSet({
			client,
			path: { projectId, timelineId },
			body: {
				action: "PULL",
				exportId,
				nleTimelineId: plan.timeline.id,
				nleTimelineName: plan.timeline.name,
				hostName: plan.capabilities.hostName,
				nleMarkers: toSnapshot(plan.nleMarkers),
				summary: { nle: pullSummary(plan, toRemove, takeOut) },
			},
			throwOnError: true,
		}));
	}

	const result = await writeToNle(context, markerSetId, plan, toRemove, takeOut);
	const report = pullReport(plan, result.written, result.failures, result.removed, previewed, note);
	report.warnings.push(...result.warnings);
	return { ...report, markerSetId };
}

export const pullSummary = (plan: PullPlan, toRemove: unknown[], takeOut: unknown[]) => ({
	added: plan.add.length,
	updated: plan.update.length,
	removed: toRemove.length + takeOut.length,
});

/**
 * The pull plan with only the chosen rows (DiffRow.key, see previewPull) in the filter: new and
 * changed markers not in it are skipped, markers deleted in PostPin in it are deleted in the NLE
 * (toRemove), markers deleted in the NLE in it come back, done markers in it are taken out of the
 * NLE (takeOut).
 */
export function selectPull(
	fullPlan: PullPlan,
	chosen: ReadonlySet<string>,
	scope: SyncScope = ALL_MARKERS,
) {
	const preview = previewPull(fullPlan);
	const selected = scopedSelection(preview, chosen, scope);
	const pick = <T>(items: T[], prefix: RowPrefix) =>
		items.filter((_, i) => selected.has(rowKey(prefix, i)));
	const plan: PullPlan = {
		...fullPlan,
		add: [
			...pick(fullPlan.add, "new"),
			...pick(fullPlan.deletedInNle, "back").map((server) => ({
				server,
				marker: toNleMarker(server, null, fullPlan),
			})),
		],
		update: pick(fullPlan.update, "changed"),
		// Below only what's in the filter: links aren't refreshed and nothing is warned about outside it
		link: fullPlan.link.filter((p) => inScope(pairSides(p, fullPlan), scope)),
		keptInNle: fullPlan.keptInNle.filter((p) => inScope(pairSides(p, fullPlan), scope)),
		deletedInNle: fullPlan.deletedInNle.filter(
			(server, i) =>
				!selected.has(rowKey("back", i)) && inScope([serverState(server, fullPlan)], scope),
		),
		deletedInPostPin: fullPlan.deletedInPostPin.filter(({ nle }) =>
			inScope([nleState(nle, fullPlan)], scope),
		),
		done: pick(fullPlan.done, "done"),
	};
	return {
		plan,
		toRemove: pick(fullPlan.deletedInPostPin, "gone"),
		takeOut: plan.done.filter(({ nle }) => nle.nleId),
		note: outsideNote(preview, scope),
	};
}

/**
 * Writes a pull's markers into the NLE, removes the ones to delete or take out, and links them in
 * PostPin. closed: markers a push in the same action closed, they leave the NLE too. Takes no
 * backup, the caller did.
 */
export async function writeToNle(
	context: SyncContext,
	markerSetId: string | null,
	plan: PullPlan,
	toRemove: PullPlan["deletedInPostPin"],
	takeOut: Pair[],
	closed: { id: string; nleId: string; syncHash: string }[] = [],
) {
	const { nle, client, projectId, timelineId, exportId } = context;
	const warnings: string[] = [];
	const links: { id: string; nleId: string | null; syncHash: string | null }[] = [];

	// Removing first frees the frames, Resolve takes one marker per frame
	let removeError: string | null = null;
	const removeIds = [
		...[...toRemove, ...takeOut].flatMap(({ nle }) => (nle.nleId ? [nle.nleId] : [])),
		...closed.map((c) => c.nleId),
	];
	if (removeIds.length > 0) {
		try {
			await nle.removeMarkers(removeIds);
		} catch (err) {
			removeError = err instanceof Error ? err.message : String(err);
		}
	}

	const categories = await addHostCategories(nle, plan, [...plan.add, ...plan.update]);
	const writes = categories.writes;
	if (categories.warning) warnings.push(categories.warning);

	const results = writes.length > 0 ? await nle.setMarkers(writes.map((w) => w.marker)) : [];
	const failures: Failure[] = [];
	// What really got written, the plan's counts are only what was tried
	const written = { added: 0, updated: 0 };
	const successful: { marker: NleMarker; previous?: NleMarker }[] = [];
	writes.forEach(({ server, marker }, i) => {
		const result = results[i];
		if (result?.error || !result?.nleId) {
			failures.push({ name: server.name, error: result?.error ?? "not written" });
		}
		if (!result?.nleId) return;
		if (i < plan.add.length) {
			written.added++;
			successful.push({ marker });
		} else {
			written.updated++;
			successful.push({ marker, previous: plan.update[i - plan.add.length]!.nle });
		}
		links.push({
			id: server.id,
			nleId: result.nleId,
			syncHash: syncHash(serverState(server, plan)),
		});
	});
	if (markerSetId) {
		const warning = await saveEditorChanges(
			context,
			markerSetId,
			editorChanges(plan.nleMarkers, successful, removeError ? [] : removeIds),
		);
		if (warning) warnings.push(warning);
	}
	for (const { nle: nleMarker, server, syncHash } of plan.link) {
		links.push({ id: server.id, nleId: nleMarker.nleId, syncHash });
	}

	// Taken out, a done marker is in the NLE no more: unlinked, the next push doesn't miss it and an
	// NLE id given again later can't pair with it. Still linked when the NLE couldn't remove it, so
	// the next pull offers it again.
	if (!removeError) {
		for (const { server } of takeOut) {
			links.push({ id: server.id, nleId: null, syncHash: syncHash(serverState(server, plan)) });
		}
		for (const { id, syncHash } of closed) links.push({ id, nleId: null, syncHash });
	}

	// Links even when some markers failed, so the next pull updates the written ones instead of
	// adding them again
	const forgetDeleted = removeError ? [] : toRemove.map(({ deleted }) => deleted.markerId);
	if (links.length > 0 || forgetDeleted.length > 0) {
		await linkMarkers({
			client,
			path: { projectId, timelineId, exportId },
			body: { nleTimelineId: plan.timeline.id, links: dedupeNleIds(links), forgetDeleted },
			throwOnError: true,
		});
	}
	if (removeError) warnings.push(`Some markers couldn't be deleted: ${removeError}`);
	return {
		written,
		failures,
		removed: {
			removed: removeError ? 0 : toRemove.length,
			takenOut: removeError ? 0 : takeOut.length,
		},
		closedOut: removeError ? 0 : closed.length,
		warnings,
	};
}

/**
 * Lets a host that can (Capabilities.createsCategories) add the categories the markers need
 * ("Baselight VFX" becomes "VFX" in Baselight), so they get the category there instead of a tag.
 * Returns the writes made again with the new palette. A category the host couldn't add stays a
 * tag, which the warning says.
 */
async function addHostCategories<W extends { server: ServerMarker; marker: NleMarker }>(
	nle: NleBridge,
	plan: PullPlan,
	writes: W[],
): Promise<{ writes: W[]; warning: string | null }> {
	if (!plan.capabilities.createsCategories || !nle.ensureCategories) {
		return { writes, warning: null };
	}
	const missing = missingHostCategories(
		writes.map((w) => w.server),
		plan,
	);
	if (missing.length === 0) return { writes, warning: null };
	const host = plan.capabilities.hostName;
	let error: string | null = null;
	try {
		plan.capabilities = { ...plan.capabilities, palette: await nle.ensureCategories(missing) };
	} catch (err) {
		error = err instanceof Error ? err.message : String(err);
	}
	const rewritten = writes.map((w) => ({
		...w,
		marker: toNleMarker(w.server, w.marker.nleId, plan),
	}));
	const notAdded = missingHostCategories(
		writes.map((w) => w.server),
		plan,
	);
	if (notAdded.length === 0) return { writes: rewritten, warning: null };
	const names = notAdded.map((c) => `"${c.name}"`).join(", ");
	return {
		writes: rewritten,
		warning:
			`${notAdded.length === 1 ? "The category" : "The categories"} ${names} couldn't be added ` +
			`in ${host}, the markers carry ${notAdded.length === 1 ? "it" : "them"} as tag` +
			(error ? `: ${error}` : "."),
	};
}

// Two markers can't share an NLE id; an adapter returning one twice keeps it on the first
function dedupeNleIds<T extends { nleId: string | null }>(links: T[]) {
	const seen = new Set<string>();
	return links.map((link) => {
		if (!link.nleId) return link;
		if (seen.has(link.nleId)) return { ...link, nleId: null };
		seen.add(link.nleId);
		return link;
	});
}

export interface Failure {
	name: string;
	error: string;
}

// One line per reason, naming a few of its markers
export function describeFailures(failures: Failure[]) {
	const byError = new Map<string, string[]>();
	for (const { name, error } of failures) {
		byError.set(error, [...(byError.get(error) ?? []), `"${name || "Untitled"}"`]);
	}
	return [...byError].map(([error, names]) => {
		const shown = names.slice(0, 3).join(", ");
		return `${names.length > 3 ? `${shown} and ${names.length - 3} more` : shown}: ${error}`;
	});
}

// removed: markers deleted in PostPin that were removed, takenOut: done markers taken out
function pullReport(
	plan: PullPlan,
	written: { added: number; updated: number },
	failures: Failure[],
	{ removed, takenOut }: { removed: number; takenOut: number },
	previewed: boolean,
	outside: string | null = null,
): Omit<SyncReport, "markerSetId"> {
	const host = plan.capabilities.hostName;
	const failed = failures.length;
	const changes = [
		written.added && `${written.added} new`,
		written.updated && `${written.updated} updated`,
		removed && `${removed} deleted`,
		takenOut && `${takenOut} done taken out`,
	].filter(Boolean);
	const warnings: string[] = [];
	if (failed) {
		warnings.push(
			`${count(failed, "marker")} couldn't be written to ${host}:`,
			...describeFailures(failures),
		);
	}
	const message = withNote(
		withNote(
			changes.length
				? `Synced to ${host}: ${changes.join(", ")}.`
				: failed
					? `Nothing could be written to ${host}.`
					: "Nothing to sync.",
			// Without a preview, the user wouldn't know why markers closed in PostPin don't come
			previewed ? null : doneLeftOutNote(plan),
		),
		outside,
	);
	if (previewed) return { message, warnings };
	const conflicts = plan.update.filter((u) => u.conflict).length;
	if (conflicts) {
		warnings.push(
			`${count(conflicts, "marker")} changed in ${host} and in PostPin: PostPin's version won. ` +
				"Undo it in the history if that was wrong.",
		);
	}
	if (plan.keptInNle.length) {
		warnings.push(
			`${count(plan.keptInNle.length, "marker")} changed in ${host} since the last sync ` +
				`kept ${host}'s version. Sync to PostPin to upload ${plan.keptInNle.length === 1 ? "it" : "them"}.`,
		);
	}
	if (plan.deletedInNle.length) {
		warnings.push(
			`${count(plan.deletedInNle.length, "marker")} deleted in ${host} ` +
				`${plan.deletedInNle.length === 1 ? "wasn't" : "weren't"} added again.`,
		);
	}
	const kept = plan.deletedInPostPin.length - removed;
	if (kept > 0) {
		warnings.push(
			`${count(kept, "marker")} deleted in PostPin ${kept === 1 ? "stays" : "stay"} in ${host}.`,
		);
	}
	return { message, warnings };
}

/** Says that the markers closed in PostPin stay out of the NLE, null when there are none */
function doneLeftOutNote(plan: PullPlan) {
	const n = plan.doneLeftOut.length;
	if (!n) return null;
	return (
		`${count(n, "done marker")} ${n === 1 ? "stays" : "stay"} in PostPin only. ` +
		`Open ${n === 1 ? "it" : "one"} again there to bring it here.`
	);
}

// ─── Delete all ──────────────────────────────────────────────────────────────

export interface ClearContext {
	nle: NleBridge;
	client: Client;
	projectId: string;
	timelineId: string;
	exportId: string | null;
	/** see SyncContext */
	expectedNleTimeline?: ExpectedTimeline;
}

/** Deletes all of the NLE timeline's markers, after a backup */
export async function clearMarkers({
	nle,
	client,
	projectId,
	timelineId,
	exportId,
	expectedNleTimeline,
}: ClearContext): Promise<SyncReport> {
	const [markers, capabilities, timeline] = await Promise.all([
		nle.getMarkers(),
		nle.getCapabilities(),
		nle.getTimelineInfo(),
	]);
	if (!timeline) throw new Error(`No timeline open in ${capabilities.hostName}`);
	expectOpenTimeline(timeline, expectedNleTimeline, capabilities.hostName);
	if (markers.length === 0) {
		return { message: "There are no markers to delete.", warnings: [], markerSetId: null };
	}
	const { data } = await createMarkerSet({
		client,
		path: { projectId, timelineId },
		body: {
			action: "CLEAR",
			exportId,
			nleTimelineId: timeline.id,
			nleTimelineName: timeline.name,
			hostName: capabilities.hostName,
			nleMarkers: toSnapshot(markers),
			summary: { nle: { added: 0, updated: 0, removed: markers.length } },
		},
		throwOnError: true,
	});
	await nle.clearMarkers();
	return {
		message: `Deleted ${count(markers.length, "marker")} in ${capabilities.hostName}.`,
		warnings: [],
		markerSetId: data.id,
	};
}

// ─── Preview: what an action changes on its target ───────────────────────────

export interface DiffRow {
	/** what applyPush / applyPull take in `selected` */
	key: string;
	/**
	 * restore: deleted on the target since the last sync, comes back only when the user wants.
	 * done: closed in PostPin, taken out of the NLE (in both modes, it's no deletion)
	 */
	kind: "add" | "update" | "remove" | "restore" | "done";
	name: string;
	/** on the target side: NLE frames for a pull, PostPin frames for a push */
	frame: number;
	categoryName: string;
	/** for updates: what changes, e.g. 'Name: "A" → "B"' */
	changes: string[];
	/** the marker on the sides that have it, for the filter (see inScope) */
	sides: ScopeSide[];
	/** the marker is done and leaves the NLE with this sync */
	takenOut: boolean;
}

export interface SyncPreview {
	/** where the changes go */
	target: "nle" | "postpin";
	hostName: string;
	frameRate: FrameRate | null;
	/** added and changed markers, and done markers taken out of the NLE */
	rows: DiffRow[];
	/** markers deleted on the other side; only deleted on the target with the user's yes */
	removals: DiffRow[];
	/** markers deleted on the target; only brought back with the user's yes */
	restores: DiffRow[];
	/** things the user should know before applying */
	notes: string[];
	/** the project's category colors ("#rrggbb") by lower-case name */
	categoryColors: Record<string, string>;
}

const allRows = (preview: SyncPreview) => [
	...preview.rows,
	...preview.removals,
	...preview.restores,
];

export const categoryColors = (loaded: Loaded) =>
	Object.fromEntries(loaded.categories.map((c) => [c.name.toLowerCase(), c.color]));

export const previewHasChanges = (preview: SyncPreview) =>
	preview.rows.length + preview.removals.length + preview.restores.length > 0;

// What differs between two states, in words. Frames and lengths count on the target side.
export function describeChanges(before: SyncState, after: SyncState) {
	const changes: string[] = [];
	if (before.name !== after.name) changes.push(`Name: "${before.name}" → "${after.name}"`);
	if ((before.description ?? "") !== (after.description ?? "")) changes.push("Note changed");
	if (before.frame !== after.frame) changes.push("Moved");
	if (before.duration !== after.duration) changes.push("Length changed");
	if (before.categoryName.toLowerCase() !== after.categoryName.toLowerCase()) {
		changes.push(`Category: ${before.categoryName || "none"} → ${after.categoryName}`);
	}
	if (before.resolved !== after.resolved) changes.push(after.resolved ? "Closed" : "Reopened");
	return changes;
}

// state: the marker as the target gets it; other: as the other side has it, for updates
const row = (
	key: string,
	kind: DiffRow["kind"],
	state: SyncState,
	frame: number,
	changes: string[] = [],
	other?: SyncState,
): DiffRow => ({
	key,
	kind,
	name: state.name,
	frame,
	categoryName: state.categoryName,
	changes,
	sides: [state, ...(other ? [other] : [])].map(({ categoryName, resolved }) => ({
		categoryName,
		resolved,
	})),
	takenOut: kind === "done",
});

// A pushed row whose marker the push closes: it leaves the NLE
const closing = (r: DiffRow, host: string): DiffRow =>
	r.sides[0]?.resolved
		? { ...r, takenOut: true, changes: [...r.changes, `Taken out of ${host}`] }
		: r;

export function previewPush(plan: PushPlan): SyncPreview {
	const host = plan.capabilities.hostName;
	const rows: DiffRow[] = [
		...plan.create.map(({ state }, i) => row(rowKey("new", i), "add", state, state.frame)),
		...plan.update.map(({ server, state, conflict }, i) => {
			const before = serverState(server, plan);
			return row(
				rowKey("changed", i),
				"update",
				state,
				state.frame,
				[
					...describeChanges(before, state),
					...(conflict ? [`Also changed in PostPin, ${host}'s version wins`] : []),
				],
				before,
			);
		}),
	].map((r) => closing(r, host));
	const removals = plan.deletedInNle.map((m, i) => {
		const state = serverState(m, plan);
		return row(rowKey("gone", i), "remove", state, state.frame);
	});
	const restores = plan.deletedInPostPin.map((nle, i) => {
		const state = nleState(nle, plan);
		return closing(row(rowKey("back", i), "restore", state, state.frame), host);
	});
	const notes = [
		plan.keptInPostPin.length &&
			`${count(plan.keptInPostPin.length, "marker")} changed in PostPin since the last sync ` +
				"keep PostPin's version.",
	].filter((n): n is string => !!n);
	return {
		target: "postpin",
		hostName: host,
		frameRate: plan.frameRate,
		rows,
		removals,
		restores,
		notes,
		categoryColors: categoryColors(plan),
	};
}

export function previewPull(plan: PullPlan): SyncPreview {
	const host = plan.capabilities.hostName;
	const toNle = (state: SyncState) => state.frame + plan.frameOffset;
	const rows: DiffRow[] = [
		...plan.add.map(({ server }, i) => {
			const state = serverState(server, plan);
			return row(rowKey("new", i), "add", state, toNle(state));
		}),
		...plan.update.map(({ nle, server, conflict }, i) => {
			const state = serverState(server, plan);
			const before = nleState(nle, plan, server.duration);
			return row(
				rowKey("changed", i),
				"update",
				state,
				toNle(state),
				[
					...describeChanges(before, state),
					...(conflict ? [`Also changed in ${host}, PostPin's version wins`] : []),
				],
				before,
			);
		}),
		...plan.done.map(({ nle, server }, i) =>
			row(
				rowKey("done", i),
				"done",
				serverState(server, plan),
				nle.frame,
				[`Done in PostPin, taken out of ${host}`],
				nleState(nle, plan, server.duration),
			),
		),
	];
	const removals = plan.deletedInPostPin.map(({ nle }, i) =>
		row(rowKey("gone", i), "remove", nleState(nle, plan), nle.frame),
	);
	const restores = plan.deletedInNle.map((server, i) => {
		const state = serverState(server, plan);
		return row(rowKey("back", i), "restore", state, toNle(state));
	});
	const notes = [
		plan.keptInNle.length &&
			`${count(plan.keptInNle.length, "marker")} changed in ${host} since the last sync ` +
				`keep ${host}'s version.`,
		plan.frameOffset !== 0 &&
			"The export starts at another timecode than the timeline, the markers are shifted to match.",
		doneLeftOutNote(plan),
	].filter((n): n is string => !!n);
	return {
		target: "nle",
		hostName: host,
		frameRate: plan.frameRate,
		rows,
		removals,
		restores,
		notes,
		categoryColors: categoryColors(plan),
	};
}

export type SyncMode = "add" | "match";

/**
 * The rows a mode applies: "add" writes the new and changed markers only; "match" makes the target
 * like the source, which also deletes what the source lost and brings back what the target deleted.
 * With a filter only its rows: "match" then makes the target like the source within the filter.
 */
export function selectionFor(preview: SyncPreview, mode: SyncMode, scope = ALL_MARKERS) {
	const rows = mode === "match" ? allRows(preview) : preview.rows;
	return new Set(rows.flatMap((r) => (inScope(r.sides, scope) ? [r.key] : [])));
}
