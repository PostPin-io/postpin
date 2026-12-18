import { matchesSearch } from "#lib/search.ts";

export type SortField =
	| "timecode"
	| "title"
	| "category"
	| "responses"
	| "user"
	| "createdAt"
	| "updatedAt"
	| "resolvedAt";
export type SortDirection = "asc" | "desc";

/** What the list sorts by, in the order the column menu (and the phone's menu) offer it */
export const SORT_FIELDS: readonly { field: SortField; label: string }[] = [
	{ field: "timecode", label: "Timecode" },
	{ field: "title", label: "Title" },
	{ field: "category", label: "Category" },
	{ field: "responses", label: "Responses" },
	{ field: "user", label: "Author" },
	{ field: "createdAt", label: "Created" },
	{ field: "updatedAt", label: "Updated" },
	{ field: "resolvedAt", label: "Closed" },
];

type SortableMarker = {
	updatedAt: Date | string;
	createdAt: Date | string;
	frame: number;
	author?: { name: string } | null;
	/** Share-link guests have no account: their name stands in for the author's */
	guest?: { name: string | null } | null;
	name?: string | null;
	description?: string | null;
	category?: { name: string } | null;
	responses?: unknown[];
	resolvedAt?: Date | string | null;
};

/**
 * The title the list shows: the name, or without one the description's first line ("" for an
 * untitled marker)
 */
export function markerTitle(m: Pick<SortableMarker, "name" | "description">): string {
	return (
		m.name?.trim() ||
		(m.description
			?.split("\n")
			.map((line) => line.trim())
			.find(Boolean) ??
			"")
	);
}

/** Who wrote a marker: the guest's name, the author's, or "Deleted User" */
export const markerAuthorName = (m: Pick<SortableMarker, "author" | "guest">) =>
	m.guest?.name ?? m.author?.name ?? "Deleted User";

/** Two letters for tight spots: "Laurenz Jänsch" → "LJ", "Laurenz" → "LA" */
export function initials(name: string): string {
	const parts = name.trim().split(/\s+/);
	const letters = parts.length > 1 ? parts[0]![0]! + parts[1]![0]! : parts[0]!.slice(0, 2);
	return letters.toUpperCase();
}

const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });
const time = (date: Date | string) => new Date(date).getTime();

/**
 * Sorted copy of `list`; the input stays untouched. Markers alike in `field` (the same category,
 * as many responses) stay in timeline order. What has no value (an open marker by Closed, an
 * untitled one by Title) comes last either way round.
 */
export function sortMarkers<T extends SortableMarker>(
	list: T[],
	field: SortField,
	direction: SortDirection,
): T[] {
	const dir = direction === "asc" ? 1 : -1;
	/** null: no value, last in both directions */
	const key = (m: T): number | string | null => {
		switch (field) {
			case "timecode":
				return m.frame;
			case "title":
				return markerTitle(m) || null;
			case "category":
				return m.category?.name ?? null;
			case "responses":
				return m.responses?.length ?? 0;
			case "user":
				// A deleted user or an unnamed guest ("Deleted User" in the list) has no name to sort by
				return m.guest?.name || m.author?.name || null;
			case "createdAt":
				return time(m.createdAt);
			case "updatedAt":
				return time(m.updatedAt);
			case "resolvedAt":
				return m.resolvedAt ? time(m.resolvedAt) : null;
		}
	};
	const compare = (a: T, b: T) => {
		const ka = key(a);
		const kb = key(b);
		if (ka === null || kb === null) return ka === kb ? 0 : ka === null ? 1 : -1;
		return (
			dir * (typeof ka === "string" ? collator.compare(ka, kb as string) : ka - (kb as number))
		);
	};
	return [...list].sort((a, b) => compare(a, b) || a.frame - b.frame);
}

/** How the marker list shows dates: short on the card, with the time in its tooltip */
export const markerDateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "short" });
export const markerDateTimeFormat = new Intl.DateTimeFormat(undefined, {
	dateStyle: "medium",
	timeStyle: "short",
});

type SearchableMarker = {
	name: string;
	description?: string | null;
	responses: { content: string }[];
	author?: { name: string } | null;
	guest?: { name: string | null } | null;
	createdAt?: Date | string;
};

/** Everything a search can hit; dates as the list shows them, so a typed date is found */
function searchableTexts(m: SearchableMarker): string[] {
	const texts = [m.name, m.description ?? "", ...m.responses.map((r) => r.content)];
	if (m.author?.name) texts.push(m.author.name);
	if (m.guest?.name) texts.push(m.guest.name);
	if (m.createdAt) {
		const created = new Date(m.createdAt);
		texts.push(markerDateFormat.format(created), markerDateTimeFormat.format(created));
	}
	return texts;
}

/** Case-insensitive search in name, description, responses, author and creation date. */
export function searchMarkers<T extends SearchableMarker>(markers: T[], search: string): T[] {
	return markers.filter((m) => searchableTexts(m).some((text) => matchesSearch(text, search)));
}
/**
 * Category filter AND text search, applied together.
 * No category selected = all categories; empty search = no text filter.
 */
export function filterMarkers<T extends SearchableMarker & { categoryId: string }>(
	markers: T[],
	categoryIds: string[],
	search: string,
): T[] {
	const inCategories =
		categoryIds.length === 0 ? markers : markers.filter((m) => categoryIds.includes(m.categoryId));
	return searchMarkers(inCategories, search);
}

/**
 * Shift-click selection: everything between `anchorId` and `id` in display order.
 * Without a usable anchor, only `id` is selected and becomes the new anchor.
 */
export function selectRange(
	orderedIds: string[],
	anchorId: string | null,
	id: string,
): { selected: string[]; anchor: string | null } {
	const from = anchorId ? orderedIds.indexOf(anchorId) : -1;
	const to = orderedIds.indexOf(id);
	if (from === -1 || to === -1) return { selected: [id], anchor: id };
	return {
		selected: orderedIds.slice(Math.min(from, to), Math.max(from, to) + 1),
		anchor: anchorId,
	};
}

/**
 * The user's own marker with exactly this range: adding one there again selects it instead.
 * Someone else's marker on the same frame doesn't keep the user from adding their own.
 */
export function ownMarkerAt<T extends { frame: number; duration: number; isOwn: boolean }>(
	markers: T[],
	range: { frame: number; duration: number },
): T | undefined {
	return markers.find((m) => m.isOwn && m.frame === range.frame && m.duration === range.duration);
}
