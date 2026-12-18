import type { Prisma } from "@postpin-io/shared/db";
import {
	MARKER_SET_FORMAT,
	changeCounts,
	exportChanges,
	type MarkerSetSummary,
	type NleMarkerSnapshot,
	type PostPinMarkerSnapshot,
	type PostPinMarkerSnapshotEntry,
	type PostPinResponseSnapshot,
} from "@postpin-io/shared/logic/marker-sets";
import type { MarkerSetAction } from "@postpin-io/shared/db/enums";
import { markerChanged, touchExports } from "#lib/server/activity.ts";

type Tx = Prisma.TransactionClient;

/**
 * Deletes markers and remembers them as deleted, so the plugins neither push them back from the NLE
 * nor keep them there (a pull offers to remove them). Every deletion of markers that may be in an
 * NLE goes through here; deleting a whole export doesn't need it.
 */
export async function deleteMarkersRecorded(tx: Tx, where: Prisma.MarkerWhereInput) {
	const markers = await tx.marker.findMany({
		where,
		select: {
			id: true,
			exportId: true,
			nleId: true,
			nleTimelineId: true,
			syncHash: true,
			guestId: true,
			categoryId: true,
		},
	});
	if (markers.length === 0) return markers;
	await tx.deletedMarker.createMany({
		data: markers.map((m) => ({
			markerId: m.id,
			exportId: m.exportId,
			nleId: m.nleId,
			nleTimelineId: m.nleTimelineId,
			syncHash: m.syncHash,
		})),
		skipDuplicates: true,
	});
	await tx.marker.deleteMany({ where: { id: { in: markers.map((m) => m.id) } } });
	// leaves no row behind for the activity query
	await touchExports(
		tx,
		markers.map((m) => m.exportId),
	);
	return markers;
}

/** What a snapshot needs of a marker; see toSnapshotEntry */
export const snapshotInclude = {
	category: { select: { name: true, color: true } },
	responses: { orderBy: { createdAt: "asc" } },
	pointers: { orderBy: { createdAt: "asc" } },
} as const satisfies Prisma.MarkerInclude;

type SnapshotMarker = Prisma.MarkerGetPayload<{ include: typeof snapshotInclude }>;

/** A marker with everything needed to bring it back when it was deleted since */
export function toSnapshotEntry(m: SnapshotMarker): PostPinMarkerSnapshotEntry {
	return {
		id: m.id,
		name: m.name,
		description: m.description,
		frame: m.frame,
		duration: m.duration,
		categoryId: m.categoryId,
		categoryName: m.category.name,
		categoryColor: m.category.color,
		nleId: m.nleId,
		nleTimelineId: m.nleTimelineId,
		syncHash: m.syncHash,
		authorId: m.authorId,
		guestId: m.guestId,
		resolvedAt: m.resolvedAt?.toISOString() ?? null,
		resolvedById: m.resolvedById,
		resolvedByGuestId: m.resolvedByGuestId,
		shared: m.shared,
		createdAt: m.createdAt.toISOString(),
		responses: m.responses.map((r) => ({
			id: r.id,
			content: r.content,
			authorId: r.authorId,
			guestId: r.guestId,
			visibleToGuests: r.visibleToGuests,
			createdAt: r.createdAt.toISOString(),
			updatedAt: r.updatedAt.toISOString(),
		})),
		pointers: m.pointers.map((p) => ({
			id: p.id,
			kind: p.kind,
			x: p.x,
			y: p.y,
			width: p.width,
			height: p.height,
			color: p.color,
			createdAt: p.createdAt.toISOString(),
		})),
	};
}

/** The export's markers as they are now, with what's needed to bring deleted ones back */
export async function snapshotExportMarkers(
	tx: Tx,
	exportId: string,
): Promise<PostPinMarkerSnapshot> {
	const markers = await tx.marker.findMany({
		where: { exportId },
		orderBy: { frame: "asc" },
		include: snapshotInclude,
	});
	return { format: MARKER_SET_FORMAT, markers: markers.map(toSnapshotEntry) };
}

// Compare only the markers this transaction wrote. A later sync or an unrelated edit
// must never supply the "after" values of a historical change.
export async function recordExportChanges(
	tx: Tx,
	exportId: string,
	before: PostPinMarkerSnapshot,
	writtenIds: string[],
	deletedIds: string[],
) {
	const after = await tx.marker.findMany({
		where: { exportId, id: { in: writtenIds } },
		select: {
			id: true,
			name: true,
			description: true,
			frame: true,
			duration: true,
			categoryId: true,
			category: { select: { name: true, color: true } },
			resolvedAt: true,
			shared: true,
		},
	});
	before.changes = exportChanges(
		before.markers,
		after.map((marker) => ({
			...marker,
			resolvedAt: marker.resolvedAt?.toISOString() ?? null,
			categoryName: marker.category.name,
			categoryColor: marker.category.color,
		})),
		deletedIds,
	);
	return changeCounts(before.changes);
}

export interface MarkerSetInput {
	action: MarkerSetAction;
	timelineId: string;
	exportId: string | null;
	nleTimelineId: string;
	nleTimelineName: string | null;
	hostName: string;
	createdById: string;
	summary: MarkerSetSummary;
	nleMarkers: NleMarkerSnapshot;
	/** taken from the export when left out */
	postpinMarkers?: PostPinMarkerSnapshot | null;
}

/** Stores a backup; the export's markers are read in the same transaction as the action */
export async function createMarkerSet(tx: Tx, input: MarkerSetInput) {
	const postpinMarkers =
		input.postpinMarkers !== undefined
			? input.postpinMarkers
			: input.exportId
				? await snapshotExportMarkers(tx, input.exportId)
				: null;
	return tx.markerSet.create({
		data: {
			action: input.action,
			timelineId: input.timelineId,
			exportId: input.exportId,
			nleTimelineId: input.nleTimelineId,
			nleTimelineName: input.nleTimelineName,
			hostName: input.hostName,
			createdById: input.createdById,
			summary: input.summary as Prisma.InputJsonValue,
			// A new backup can accept one report of the editor's successful writes.
			// Old backups and clears never need a report.
			nleMarkers: {
				...input.nleMarkers,
				...(input.summary.nle && input.action !== "CLEAR" && { awaitingChanges: true }),
			} as unknown as Prisma.InputJsonValue,
			...(postpinMarkers && {
				postpinMarkers: postpinMarkers as unknown as Prisma.InputJsonValue,
			}),
		},
		select: { id: true },
	});
}

const sameFields = (
	a: Pick<PostPinMarkerSnapshotEntry, "name" | "description" | "frame" | "duration" | "categoryId">,
	b: Pick<PostPinMarkerSnapshotEntry, "name" | "description" | "frame" | "duration" | "categoryId">,
) =>
	a.name === b.name &&
	(a.description ?? "") === (b.description ?? "") &&
	a.frame === b.frame &&
	a.duration === b.duration &&
	a.categoryId === b.categoryId;

/**
 * Brings the export's markers back to a snapshot: markers added since are deleted (and remembered
 * as deleted, so a pull removes them from the NLE too), changed ones get their old fields back and
 * deleted ones come back with their responses and pointers. Responses and pointers added since to
 * markers that stay are kept.
 */
export async function restoreExportMarkers(
	tx: Tx,
	exportId: string,
	projectId: string,
	snapshot: PostPinMarkerSnapshot,
	before: PostPinMarkerSnapshot,
) {
	const currentById = new Map(before.markers.map((m) => [m.id, m]));
	const wanted = new Set(snapshot.markers.map((m) => m.id));

	const removed = await deleteMarkersRecorded(tx, {
		exportId,
		id: { notIn: [...wanted] },
	});

	// The snapshot's NLE ids may sit on other markers by now; free them first (unique per export)
	const nleIds = snapshot.markers.flatMap((m) => (m.nleId ? [m.nleId] : []));
	if (nleIds.length > 0) {
		await tx.marker.updateMany({
			where: { exportId, nleId: { in: nleIds } },
			data: { nleId: null },
		});
	}

	const categoryOf = await categoryResolver(tx, projectId);
	const existingUsers = await existingIds(
		snapshot.markers.flatMap((m) => [
			m.authorId,
			m.resolvedById ?? null,
			...m.responses.map((r) => r.authorId),
		]),
		(ids) => tx.user.findMany({ where: { id: { in: ids } }, select: { id: true } }),
	);
	const existingGuests = await existingIds(snapshot.markers.flatMap(guestIdsOf), (ids) =>
		tx.shareGuest.findMany({ where: { id: { in: ids } }, select: { id: true } }),
	);
	const user = (id: string | null) => (id && existingUsers.has(id) ? id : null);

	for (const m of snapshot.markers) {
		const categoryId = await categoryOf(m);
		const fields = {
			name: m.name,
			description: m.description,
			frame: m.frame,
			duration: m.duration,
			categoryId,
			nleId: m.nleId,
			nleTimelineId: m.nleTimelineId,
			syncHash: m.syncHash,
			...resolutionOf(m, existingUsers, existingGuests),
			...sharingOf(m),
		};
		const existing = currentById.get(m.id);
		if (existing) {
			const fieldsChanged = !sameFields(existing, { ...m, categoryId });
			const changed =
				fieldsChanged ||
				("resolvedAt" in fields && !!fields.resolvedAt !== !!existing.resolvedAt) ||
				("shared" in fields && fields.shared !== existing.shared);
			await tx.marker.update({
				where: { id: m.id },
				data: { ...fields, ...(changed && markerChanged()) },
			});
			continue;
		}
		await tx.marker.create({
			data: {
				id: m.id,
				...fields,
				exportId,
				createdAt: new Date(m.createdAt),
				authorId: user(m.authorId),
				guestId: m.guestId && existingGuests.has(m.guestId) ? m.guestId : null,
				responses: { create: m.responses.map(responseOf(existingUsers, existingGuests)) },
				pointers: {
					create: m.pointers.map((p) => ({
						id: p.id,
						kind: p.kind,
						x: p.x,
						y: p.y,
						width: p.width,
						height: p.height,
						color: p.color,
						createdAt: new Date(p.createdAt),
					})),
				},
			},
		});
	}
	// They exist again
	await tx.deletedMarker.deleteMany({ where: { markerId: { in: [...wanted] } } });

	return recordExportChanges(
		tx,
		exportId,
		before,
		[...wanted],
		removed.map((m) => m.id),
	);
}

/** The guests a snapshot's marker names: its author, who closed it, who replied */
export const guestIdsOf = (m: PostPinMarkerSnapshotEntry) => [
	m.guestId,
	m.resolvedByGuestId ?? null,
	...m.responses.map((r) => r.guestId ?? null),
];

/** Whether it's shared, as marker fields; none for snapshots taken before markers could be shared */
export const sharingOf = (m: PostPinMarkerSnapshotEntry) =>
	m.shared === undefined ? {} : { shared: m.shared };

/**
 * A snapshot's response, to create it again. Its author is dropped once deleted; a deleted guest's
 * response stays visible to guests, as it was.
 */
export const responseOf =
	(users: Set<string>, guests: Set<string>) => (r: PostPinResponseSnapshot) => ({
		id: r.id,
		content: r.content,
		authorId: r.authorId && users.has(r.authorId) ? r.authorId : null,
		guestId: r.guestId && guests.has(r.guestId) ? r.guestId : null,
		visibleToGuests: r.visibleToGuests ?? false,
		createdAt: new Date(r.createdAt),
	});

/**
 * A snapshot's closed state as marker fields; none for snapshots taken before markers could be
 * closed, which leaves the marker as it is. Who closed it is dropped once they're deleted.
 */
export function resolutionOf(
	m: PostPinMarkerSnapshotEntry,
	users: Set<string>,
	guests: Set<string>,
) {
	if (m.resolvedAt === undefined) return {};
	const resolved = m.resolvedAt !== null;
	return {
		resolvedAt: resolved ? new Date(m.resolvedAt!) : null,
		resolvedById: resolved && m.resolvedById && users.has(m.resolvedById) ? m.resolvedById : null,
		resolvedByGuestId:
			resolved && m.resolvedByGuestId && guests.has(m.resolvedByGuestId)
				? m.resolvedByGuestId
				: null,
	};
}

export async function existingIds(
	ids: (string | null)[],
	find: (ids: string[]) => Promise<{ id: string }[]>,
) {
	const unique = [...new Set(ids.filter((id): id is string => !!id))];
	if (unique.length === 0) return new Set<string>();
	return new Set((await find(unique)).map((row) => row.id));
}

// The snapshot's category, else one of the project's with its name, else a new one like it
export async function categoryResolver(tx: Tx, projectId: string) {
	const categories = await tx.category.findMany({
		where: { projectId },
		select: { id: true, name: true },
	});
	const byId = new Set(categories.map((c) => c.id));
	const byName = new Map(categories.map((c) => [c.name, c.id]));
	return async (
		m: Pick<PostPinMarkerSnapshotEntry, "categoryId" | "categoryName" | "categoryColor">,
	) => {
		if (byId.has(m.categoryId)) return m.categoryId;
		const named = byName.get(m.categoryName);
		if (named) return named;
		const { id } = await tx.category.create({
			data: { projectId, name: m.categoryName, color: m.categoryColor },
			select: { id: true },
		});
		byId.add(id);
		byName.set(m.categoryName, id);
		return id;
	};
}
