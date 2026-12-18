import {
	postPinHistoryMarker,
	type HistoryMarker,
	type MarkerChanges,
	type MarkerSetSideSummary,
} from "@postpin-io/shared/logic/marker-sets";
import type { MarkerSetDetail } from "@postpin-io/api-client-ts";
import { markerContent } from "../recordChanges";
import { restoredSides, type MarkerSetEntry, type HistoryUpload } from "../history";
import { hostInfo } from "./hosts";

const dayFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });
const fullFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "medium" });

function eventTime(createdAt: string) {
	const date = new Date(createdAt);
	return { createdAt, date, time: timeFormat.format(date), timestamp: fullFormat.format(date) };
}

function uploadEvent(upload: HistoryUpload) {
	return {
		kind: "UPLOAD",
		id: upload.id,
		title: upload.name,
		url: upload.url,
		...eventTime(upload.createdAt),
	} as const;
}

type HistoryEvent = HistoryEntry | ReturnType<typeof uploadEvent>;

// Uploads use the export creation time. Renames and later edits mustn't move them.
export function historyDays(
	sets: MarkerSetEntry[],
	uploads: HistoryUpload[] = [],
	now = new Date(),
) {
	const events: HistoryEvent[] = [...sets.map(historyEntry), ...uploads.map(uploadEvent)];
	events.sort((a, b) => b.date.getTime() - a.date.getTime());
	const today = now.toDateString();
	const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).toDateString();
	const days = new Map<string, { label: string; entries: HistoryEvent[] }>();
	for (const event of events) {
		const { date } = event;
		const key = date.toDateString();
		let day = days.get(key);
		if (!day) {
			const label =
				key === today ? "Today" : key === yesterday ? "Yesterday" : dayFormat.format(date);
			day = { label, entries: [] };
			days.set(key, day);
		}
		day.entries.push(event);
	}
	return [...days.values()];
}

export type HistoryEntry = ReturnType<typeof historyEntry>;

function historyEntry(set: MarkerSetEntry) {
	const sides = restoredSides(set);
	// A single Apply can change both sides and is recorded as a push.
	const kind = set.action === "PUSH" && sides.nle && sides.postpin ? "BOTH" : set.action;
	const { nle, postpin } = set.summary;
	const counts = changeKinds
		.map((kind) => ({
			kind,
			count: (nle?.[kind] ?? 0) + (postpin?.[kind] ?? 0),
		}))
		.filter((item) => item.count > 0);
	const title = {
		PUSH: "Sent to PostPin",
		PULL: "Received from PostPin",
		BOTH: "Synced both ways",
		CLEAR: "Cleared all markers",
		RESTORE: "Restored a backup",
	}[kind];
	const host = hostInfo(set.hostName).displayName;
	const direction = {
		PUSH: `Sync from ${host} to PostPin`,
		PULL: `Sync from PostPin to ${host}`,
		BOTH: `Two-way sync between ${host} and PostPin`,
		CLEAR: undefined,
		RESTORE: undefined,
	}[kind];
	return {
		set,
		kind,
		direction,
		title,
		counts,
		id: set.id,
		...eventTime(set.createdAt),
	} as const;
}

function changes(summary: MarkerSetSideSummary | undefined) {
	if (!summary) return "";
	return [
		summary.added && `${summary.added} new`,
		summary.updated && `${summary.updated} changed`,
		summary.removed && `${summary.removed} deleted`,
	]
		.filter(Boolean)
		.join(" · ");
}

export function historyDetails(set: MarkerSetEntry) {
	const host = hostInfo(set.hostName).displayName;
	const sides = restoredSides(set);
	const unavailable =
		!sides.nle && !sides.postpin
			? "No markers changed."
			: sides.postpin && !set.exportId
				? "This export is no longer available."
				: null;
	const target = [sides.nle && host, sides.postpin && "PostPin"].filter(Boolean).join(" and ");
	return {
		host,
		target,
		unavailable,
		nle: changes(set.summary.nle),
		postpin: changes(set.summary.postpin),
	};
}

const changeKinds = ["added", "updated", "removed"] as const;
export type ChangeKind = (typeof changeKinds)[number];
export type HistoryFilter = "all" | ChangeKind;
export const changeLabels = { added: "new", updated: "changed", removed: "deleted" };

export interface HistoryRow {
	side: "nle" | "postpin";
	kind: ChangeKind;
	marker: HistoryMarker;
	previous?: HistoryMarker;
}

// A clear has an unambiguous change list even before individual changes were recorded.
// Never infer other actions from the next backup: people can edit between syncs.
export function historyRows(set: MarkerSetDetail) {
	const rows: HistoryRow[] = [];
	const missing: ("nle" | "postpin")[] = [];
	const sides = restoredSides(set);
	function collect(
		side: HistoryRow["side"],
		changes: MarkerChanges | undefined,
		previous: (index: number) => HistoryMarker,
	) {
		if (!sides[side]) return;
		if (!changes) {
			missing.push(side);
			return;
		}
		for (const marker of changes.added) rows.push({ side, kind: "added", marker });
		for (const { index, after } of changes.updated)
			rows.push({ side, kind: "updated", marker: after, previous: previous(index) });
		for (const index of changes.removed)
			rows.push({ side, kind: "removed", marker: previous(index) });
	}
	const { nleMarkers: nle, postpinMarkers: postpin } = set;
	if (set.action === "CLEAR" && nle.markers.length === set.summary.nle?.removed) {
		for (const marker of nle.markers)
			rows.push({ side: "nle", kind: "removed", marker: markerContent(marker) });
	} else {
		collect("nle", nle.changes, (index) => markerContent(nle.markers[index]!));
	}
	collect("postpin", postpin?.changes, (index) => postPinHistoryMarker(postpin!.markers[index]!));
	rows.sort((a, b) => a.marker.frame - b.marker.frame);
	return { rows, missing };
}
