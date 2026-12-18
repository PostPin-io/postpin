import type { SortField } from "./marker-list.ts";

// The marker list as a table: the circle and the title always show, the other columns are picked in
// the column menu. What doesn't fit the list's width drops out from the right, the title keeps
// TITLE_MIN_WIDTH. Remembered in the browser (marker-columns.svelte.ts).

export type MarkerColumnId =
	| "timecode"
	| "duration"
	| "shared"
	| "author"
	| "responses"
	| "category"
	| "createdAt"
	| "updatedAt"
	| "resolvedAt";

export interface MarkerColumn {
	id: MarkerColumnId;
	label: string;
	/** Width in px */
	width: number;
	/** Sorts the list when its heading is clicked */
	sort?: SortField;
	/** Drops out before columns with a lower number when the list gets narrow */
	dropOrder: number;
	/** Team only: guests don't share markers */
	teamOnly?: boolean;
}

/** Left to right, after the title once it comes */
export const MARKER_COLUMNS: readonly MarkerColumn[] = [
	{ id: "timecode", label: "Timecode", width: 80, sort: "timecode", dropOrder: 1 },
	{ id: "duration", label: "Duration", width: 80, dropOrder: 6 },
	{ id: "shared", label: "Shared", width: 16, dropOrder: 4, teamOnly: true },
	{ id: "author", label: "Author", width: 16, sort: "user", dropOrder: 2 },
	{ id: "responses", label: "Responses", width: 32, sort: "responses", dropOrder: 3 },
	{ id: "category", label: "Category", width: 88, sort: "category", dropOrder: 5 },
	{ id: "createdAt", label: "Created", width: 64, sort: "createdAt", dropOrder: 7 },
	{ id: "updatedAt", label: "Updated", width: 64, sort: "updatedAt", dropOrder: 8 },
	{ id: "resolvedAt", label: "Closed", width: 64, sort: "resolvedAt", dropOrder: 9 },
];

/** The columns that stand before the title; the others follow it */
const BEFORE_TITLE: ReadonlySet<MarkerColumnId> = new Set(["timecode"]);

/** Calm by default: who, the conversation, shared and the category. The timecode is opt-in */
export const DEFAULT_MARKER_COLUMNS: readonly MarkerColumnId[] = [
	"shared",
	"author",
	"responses",
	"category",
];

/**
 * How tall the rows are: small for many markers at once, large adds a line of the description,
 * extra large two
 */
export type MarkerRowSize = "small" | "medium" | "large" | "xlarge";
export const MARKER_ROW_SIZES: readonly { id: MarkerRowSize; label: string }[] = [
	{ id: "small", label: "Small rows" },
	{ id: "medium", label: "Medium rows" },
	{ id: "large", label: "Large rows" },
	{ id: "xlarge", label: "Extra large rows" },
];
export const DEFAULT_MARKER_ROW_SIZE: MarkerRowSize = "medium";
/** Share-link guests: a line of the description, they read the markers more than they sort them */
export const DEFAULT_GUEST_MARKER_ROW_SIZE: MarkerRowSize = "large";

/** The size picked in this browser, or the default for team or guests when none is */
export const markerRowSizeFor = (picked: MarkerRowSize | null, guest: boolean): MarkerRowSize =>
	picked ?? (guest ? DEFAULT_GUEST_MARKER_ROW_SIZE : DEFAULT_MARKER_ROW_SIZE);

export const isMarkerRowSize = (size: unknown): size is MarkerRowSize =>
	MARKER_ROW_SIZES.some((s) => s.id === size);

/** The arrow and the circle in front of the title */
export const LEAD_WIDTH = 48;
/** The jump button at the end, and the column menu above it */
export const END_WIDTH = 32;
export const TITLE_MIN_WIDTH = 128;
export const COLUMN_GAP = 8;
/** Left: room for the category stroke; right: the row's own padding */
export const ROW_PADDING_LEFT = 12;
export const ROW_PADDING_RIGHT = 4;

export const isMarkerColumnId = (id: unknown): id is MarkerColumnId =>
	MARKER_COLUMNS.some((c) => c.id === id);

export interface FittedColumns {
	/** Shown, left to right; "title" marks where the title goes */
	shown: (MarkerColumn | "title")[];
	/** Picked, but the list is too narrow for them */
	dropped: MarkerColumn[];
}

/**
 * The picked columns that fit `width`, the lowest dropOrder first. A width of 0 (not measured
 * yet) shows them all, so the first frame doesn't come up empty.
 */
export function fitMarkerColumns(
	width: number,
	picked: readonly MarkerColumnId[],
	options: { guest?: boolean } = {},
): FittedColumns {
	const wanted = MARKER_COLUMNS.filter(
		(c) => picked.includes(c.id) && !(options.guest && c.teamOnly),
	);
	let free =
		width -
		ROW_PADDING_LEFT -
		ROW_PADDING_RIGHT -
		LEAD_WIDTH -
		END_WIDTH -
		TITLE_MIN_WIDTH -
		2 * COLUMN_GAP;
	const kept = new Set<MarkerColumnId>();
	for (const column of [...wanted].sort((a, b) => a.dropOrder - b.dropOrder)) {
		if (width > 0 && free < column.width + COLUMN_GAP) continue;
		free -= column.width + COLUMN_GAP;
		kept.add(column.id);
	}
	const shownColumns = wanted.filter((c) => kept.has(c.id));
	return {
		shown: [
			...shownColumns.filter((c) => BEFORE_TITLE.has(c.id)),
			"title",
			...shownColumns.filter((c) => !BEFORE_TITLE.has(c.id)),
		],
		dropped: wanted.filter((c) => !kept.has(c.id)),
	};
}

/** The CSS grid of the header and every row */
export function markerGridTemplate(shown: FittedColumns["shown"]): string {
	return [
		`${LEAD_WIDTH}px`,
		...shown.map((c) => (c === "title" ? `minmax(${TITLE_MIN_WIDTH}px, 1fr)` : `${c.width}px`)),
		`${END_WIDTH}px`,
	].join(" ");
}

/** Where the title column starts in a row: an open marker's content lines up under it */
export function markerTitleOffset(shown: FittedColumns["shown"]): number {
	let x = ROW_PADDING_LEFT + LEAD_WIDTH + COLUMN_GAP;
	for (const c of shown) {
		if (c === "title") break;
		x += c.width + COLUMN_GAP;
	}
	return x;
}
