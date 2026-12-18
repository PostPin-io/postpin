import { recordNleChanges } from "@postpin-io/api-client-ts";
import type { HistoryMarker, MarkerChanges } from "@postpin-io/shared/logic/marker-sets";
import type { NleMarker } from "./bridge";
import type { SyncContext } from "./sync";

export function markerContent({
	title,
	description,
	frame,
	duration,
	color,
}: NleMarker): HistoryMarker {
	return { title, description, frame, duration, color };
}

// Only acknowledged writes belong in history. Pair updates by the original marker, since
// some programs assign a new id on update. The backup has exactly the order of "before".
export function editorChanges(
	before: NleMarker[],
	writes: { previous?: NleMarker; marker: NleMarker }[],
	removed: string[],
): MarkerChanges {
	const changes: MarkerChanges = { added: [], updated: [], removed: [] };
	const indexes = new Map(before.map((m, i) => [m, i]));
	for (const { previous, marker } of writes) {
		const after = markerContent(marker);
		if (previous) changes.updated.push({ index: indexes.get(previous)!, after });
		else changes.added.push(after);
	}
	const ids = new Set(removed);
	before.forEach((m, i) => {
		if (m.nleId && ids.has(m.nleId)) changes.removed.push(i);
	});
	return changes;
}

// A failed detail report must not stop linking or invalidate an already completed action.
export async function saveEditorChanges(
	{ client, projectId, timelineId }: Pick<SyncContext, "client" | "projectId" | "timelineId">,
	markerSetId: string,
	body: MarkerChanges,
): Promise<string | null> {
	try {
		const result = await recordNleChanges({
			client,
			path: { projectId, timelineId, markerSetId },
			body,
		});
		// Earlier servers only store the counts.
		if (!result.error || result.response?.status === 404) return null;
	} catch {
		// Network failure after the editor has already changed.
	}
	return "The backup was saved, but individual marker changes could not be recorded.";
}
