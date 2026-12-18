import {
	DEFAULT_MARKER_COLUMNS,
	isMarkerColumnId,
	isMarkerRowSize,
	MARKER_COLUMNS,
	markerRowSizeFor,
	type MarkerColumnId,
	type MarkerRowSize,
} from "./marker-columns.ts";

const STORAGE_KEY = "MarkerListColumns";
const SIZE_KEY = "MarkerListRowSize";

/** The stored row size; null when nothing (valid) is stored, for the team's or the guests' default */
export const parseMarkerRowSize = (raw: string | null): MarkerRowSize | null =>
	isMarkerRowSize(raw) ? raw : null;

/** The stored pick, in the columns' own order; the default when nothing (valid) is stored */
export function parseMarkerColumns(raw: string | null): MarkerColumnId[] {
	if (raw === null) return [...DEFAULT_MARKER_COLUMNS];
	try {
		const parsed: unknown = JSON.parse(raw);
		if (!Array.isArray(parsed)) return [...DEFAULT_MARKER_COLUMNS];
		const picked = parsed.filter(isMarkerColumnId);
		return MARKER_COLUMNS.filter((c) => picked.includes(c.id)).map((c) => c.id);
	} catch {
		return [...DEFAULT_MARKER_COLUMNS];
	}
}

function loadSize(): MarkerRowSize | null {
	try {
		return parseMarkerRowSize(localStorage.getItem(SIZE_KEY));
	} catch {
		return null; // no storage (server, blocked)
	}
}

function load(): MarkerColumnId[] {
	try {
		return parseMarkerColumns(localStorage.getItem(STORAGE_KEY));
	} catch {
		return [...DEFAULT_MARKER_COLUMNS]; // no storage (server, blocked)
	}
}

// The columns picked for the marker list and how tall its rows are: one choice for every export,
// in this browser
class MarkerColumns {
	picked = $state<MarkerColumnId[]>(load());
	/** Null until picked: team and share-link guests start at different sizes */
	pickedSize = $state<MarkerRowSize | null>(loadSize());

	sizeFor(guest: boolean): MarkerRowSize {
		return markerRowSizeFor(this.pickedSize, guest);
	}

	setSize(size: MarkerRowSize) {
		this.pickedSize = size;
		try {
			localStorage.setItem(SIZE_KEY, size);
		} catch {
			// private window / storage blocked: the choice just isn't remembered
		}
	}

	has(id: MarkerColumnId) {
		return this.picked.includes(id);
	}

	toggle(id: MarkerColumnId) {
		const next = this.has(id) ? this.picked.filter((c) => c !== id) : [...this.picked, id];
		this.set(MARKER_COLUMNS.filter((c) => next.includes(c.id)).map((c) => c.id));
	}

	reset() {
		this.set([...DEFAULT_MARKER_COLUMNS]);
	}

	private set(picked: MarkerColumnId[]) {
		this.picked = picked;
		try {
			localStorage.setItem(STORAGE_KEY, JSON.stringify(picked));
		} catch {
			// private window / storage blocked: the choice just isn't remembered
		}
	}
}

export const markerColumns = new MarkerColumns();
