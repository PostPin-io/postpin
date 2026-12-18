// Marker sets are backups of the markers, taken before every plugin action that changes them (push,
// pull, delete all, restore). A set holds both sides as they were before the action: the NLE's
// markers (as the plugin's bridge reports them) and the export's markers in PostPin. JSON in the
// database, so the format carries a version.

export const MARKER_SET_FORMAT = 1;

/** A marker as the NLE reported it, see plugin-core's NleMarker */
export interface NleMarkerSnapshotEntry {
	nleId: string | null;
	title: string;
	description: string;
	/** absolute timeline frame */
	frame: number;
	duration?: number;
	color: string;
	customData: string | null;
}

/** Display fields written by an action. No replies, pointers or private sync data. */
export interface HistoryMarker {
	title: string;
	description: string;
	frame: number;
	duration?: number;
	color: string;
	category?: string;
	resolved?: boolean;
	shared?: boolean;
}

/** Indexes refer to the immutable array of markers in the same backup. */
export interface MarkerChanges {
	added: HistoryMarker[];
	updated: { index: number; after: HistoryMarker }[];
	removed: number[];
}

export function changeCounts(changes: MarkerChanges): MarkerSetSideSummary {
	return {
		added: changes.added.length,
		updated: changes.updated.length,
		removed: changes.removed.length,
	};
}

export interface NleMarkerSnapshot {
	/** Absent for older backups or when this side did not report its changes. */
	changes?: MarkerChanges;
	format: number;
	markers: NleMarkerSnapshotEntry[];
}

export interface PostPinResponseSnapshot {
	id: string;
	content: string;
	authorId: string | null;
	/** Written by a share-link guest; missing in snapshots taken before guests could reply */
	guestId?: string | null;
	/** Shown to guests; missing (= internal) in snapshots taken before guests could see responses */
	visibleToGuests?: boolean;
	createdAt: string;
	updatedAt: string;
}

export interface PostPinPointerSnapshot {
	id: string;
	kind: "ARROW" | "RECT";
	x: number;
	y: number;
	width: number | null;
	height: number | null;
	color: string;
	createdAt: string;
}

/** A marker of the export with everything needed to bring it back when it was deleted since */
export interface PostPinMarkerSnapshotEntry {
	id: string;
	name: string;
	description: string | null;
	frame: number;
	duration: number;
	categoryId: string;
	/** to find or recreate the category when it is gone by the time of a restore */
	categoryName: string;
	categoryColor: string;
	nleId: string | null;
	nleTimelineId: string | null;
	syncHash: string | null;
	authorId: string | null;
	guestId: string | null;
	/** Closed (done) since then; missing in snapshots taken before markers could be closed */
	resolvedAt?: string | null;
	resolvedById?: string | null;
	resolvedByGuestId?: string | null;
	/** Shown to share-link guests; missing in snapshots taken before markers could be shared */
	shared?: boolean;
	createdAt: string;
	responses: PostPinResponseSnapshot[];
	pointers: PostPinPointerSnapshot[];
}

export interface PostPinMarkerSnapshot {
	/** Absent for older backups or when this side did not report its changes. */
	changes?: MarkerChanges;
	format: number;
	markers: PostPinMarkerSnapshotEntry[];
}

type ExportMarkerContent = Pick<
	PostPinMarkerSnapshotEntry,
	| "id"
	| "name"
	| "description"
	| "frame"
	| "duration"
	| "categoryId"
	| "categoryColor"
	| "categoryName"
	| "resolvedAt"
	| "shared"
>;

export function postPinHistoryMarker(marker: ExportMarkerContent): HistoryMarker {
	return {
		title: marker.name,
		description: marker.description ?? "",
		frame: marker.frame,
		duration: marker.duration,
		color: marker.categoryColor,
		category: marker.categoryName,
		resolved: !!marker.resolvedAt,
		shared: !!marker.shared,
	};
}

/** Only user-visible changes count. Re-linking an unchanged marker isn't an edit. */
export function exportChanges(
	before: ExportMarkerContent[],
	written: ExportMarkerContent[],
	deletedIds: string[],
): MarkerChanges {
	const changes: MarkerChanges = { added: [], updated: [], removed: [] };
	const indexes = new Map(before.map((marker, i) => [marker.id, i]));
	for (const marker of written) {
		const index = indexes.get(marker.id);
		const after = postPinHistoryMarker(marker);
		if (index === undefined) {
			changes.added.push(after);
			continue;
		}
		const previous = before[index]!;
		if (
			previous.name !== marker.name ||
			(previous.description ?? "") !== after.description ||
			previous.frame !== marker.frame ||
			previous.duration !== marker.duration ||
			previous.categoryId !== marker.categoryId ||
			!!previous.resolvedAt !== after.resolved ||
			!!previous.shared !== after.shared
		) {
			changes.updated.push({ index, after });
		}
	}
	for (const id of new Set(deletedIds)) {
		const index = indexes.get(id);
		if (index !== undefined) changes.removed.push(index);
	}
	return changes;
}

/** How many markers an action added, changed and removed on one side */
export interface MarkerSetSideSummary {
	added: number;
	updated: number;
	removed: number;
}

/** What an action changed: the NLE's markers, PostPin's, or both */
export interface MarkerSetSummary {
	nle?: MarkerSetSideSummary;
	postpin?: MarkerSetSideSummary;
}

export const nleSnapshot = (markers: NleMarkerSnapshotEntry[]): NleMarkerSnapshot => ({
	format: MARKER_SET_FORMAT,
	markers,
});

/** Whether a summary side changed anything */
export const changedAny = (side: MarkerSetSideSummary | undefined) =>
	!!side && side.added + side.updated + side.removed > 0;
