import type { SeekSprites } from "@postpin-io/shared/types/SeekSprites";
import { TIMELINE_MODES, type TimelineMode } from "#lib/components/review/player/video-player.ts";

/** Pane sizes in percent: main = [video column, marker panel], left = [video, timeline] */
export type PaneLayout = {
	main: number[];
	left: number[];
};

export const DEFAULT_LAYOUT: PaneLayout = {
	main: [75, 25],
	left: [65, 35],
};

export const defaultLayout = (): PaneLayout => ({
	main: [...DEFAULT_LAYOUT.main],
	left: [...DEFAULT_LAYOUT.left],
});

const validSizes = (sizes: unknown, count: number): sizes is number[] =>
	Array.isArray(sizes) &&
	sizes.length === count &&
	sizes.every((size) => typeof size === "number" && Number.isFinite(size) && size >= 0) &&
	sizes.reduce((sum, size) => sum + size, 0) > 0;

/** Stored layout JSON → layout; anything invalid falls back to the defaults, per key. */
export function parsePaneLayout(raw: string | null): PaneLayout {
	try {
		const saved = JSON.parse(raw ?? "null");
		return {
			main: validSizes(saved?.main, 2) ? [...saved.main] : [...DEFAULT_LAYOUT.main],
			left: validSizes(saved?.left, 2) ? [...saved.left] : [...DEFAULT_LAYOUT.left],
		};
	} catch {
		return defaultLayout();
	}
}

// ─── Tall layout: for vertical video, the picture gets the full height on the left ───

/** "wide": video over the timeline, markers on the right. "tall": video on the left, the rest beside it */
export type ReviewLayout = "wide" | "tall";

/** Below this width / height the picture is portrait enough for the tall layout: 9:16 and 4:5, not 1:1 */
export const TALL_LAYOUT_MAX_ASPECT = 0.9;

/**
 * The layout someone picked, per kind of picture: wanting the wide layout for a vertical video
 * says nothing about landscape ones
 */
export type LayoutPreferences = { portrait?: ReviewLayout; landscape?: ReviewLayout };

const pictureKind = (aspect: number | null | undefined) =>
	aspect != null && aspect < TALL_LAYOUT_MAX_ASPECT ? "portrait" : "landscape";

/** The layout for a picture of this width / height; unknown sizes get the wide one */
export function reviewLayout(
	aspect: number | null | undefined,
	preferences: LayoutPreferences = {},
): ReviewLayout {
	const kind = pictureKind(aspect);
	return preferences[kind] ?? (kind === "portrait" ? "tall" : "wide");
}

/** Switching the layout: remembered for this kind of picture, forgotten again when it's the automatic one */
export function withLayout(
	preferences: LayoutPreferences,
	aspect: number | null | undefined,
	layout: ReviewLayout,
): LayoutPreferences {
	const kind = pictureKind(aspect);
	const next = { ...preferences };
	if (layout === reviewLayout(aspect)) delete next[kind];
	else next[kind] = layout;
	return next;
}

export function parseLayoutPreferences(raw: string | null): LayoutPreferences {
	try {
		const saved = JSON.parse(raw ?? "null");
		const valid = (layout: unknown): layout is ReviewLayout =>
			layout === "wide" || layout === "tall";
		const preferences: LayoutPreferences = {};
		if (valid(saved?.portrait)) preferences.portrait = saved.portrait;
		if (valid(saved?.landscape)) preferences.landscape = saved.landscape;
		return preferences;
	} catch {
		return {};
	}
}

/**
 * Pane sizes of the tall layout in percent: main = [video, side column], side = [markers, timeline].
 * main is null until someone drags it: the video column then fits the picture's width.
 */
export type TallPaneLayout = {
	main: number[] | null;
	side: number[];
};

export const DEFAULT_TALL_LAYOUT = { side: [65, 35] } as const;

export const defaultTallLayout = (): TallPaneLayout => ({
	main: null,
	side: [...DEFAULT_TALL_LAYOUT.side],
});

export function parseTallPaneLayout(raw: string | null): TallPaneLayout {
	try {
		const saved = JSON.parse(raw ?? "null");
		return {
			main: validSizes(saved?.main, 2) ? [...saved.main] : null,
			side: validSizes(saved?.side, 2) ? [...saved.side] : [...DEFAULT_TALL_LAYOUT.side],
		};
	} catch {
		return defaultTallLayout();
	}
}

/**
 * Width of the tall layout's video column in percent: as wide as the picture at the column's
 * full height, leaving at least half of the page to markers and timeline
 */
export function tallVideoPercent(
	aspect: number | null | undefined,
	area: { width: number; height: number },
	/** below the picture: the menu bar */
	chromeHeight: number,
): number {
	const MIN = 20;
	const MAX = 50;
	if (!aspect || area.width <= 0 || area.height <= chromeHeight) return 35;
	const pictureWidth = (area.height - chromeHeight) * aspect;
	return Math.min(MAX, Math.max(MIN, (pictureWidth / area.width) * 100));
}

/** Scales sizes so they add up to 100; all-zero becomes an even split. */
export function normalizeSizes(sizes: number[]): number[] {
	const total = sizes.reduce((sum, size) => sum + size, 0);
	if (total <= 0) return sizes.map(() => 100 / sizes.length);
	return sizes.map((size) => (size / total) * 100);
}

/** Stored video quality (a rendition height) → number, or "auto" for anything else. */
export function parseQuality(raw: string | null): number | "auto" {
	const saved = Number(raw);
	return saved > 0 ? saved : "auto";
}

export function parseTimelineMode(raw: string | null): TimelineMode {
	return TIMELINE_MODES.find((mode) => mode === raw) ?? "full";
}

/** One tile of a seek sprite sheet: the picture shown for times from startTime to endTime */
export interface ThumbnailImage {
	url: string;
	startTime: number;
	endTime?: number;
	width?: number;
	height?: number;
	/** where the tile sits in the sheet */
	coords?: { x: number; y: number };
	/** The same picture as a small tile, from sheets loaded ahead: shown until the sheet is there */
	fallback?: SpriteTileImage;
}

/** A tile with everything needed to cut it out of its sheet */
export interface SpriteTileImage {
	url: string;
	width: number;
	height: number;
	coords: { x: number; y: number };
}

/** The tile for a time in seconds, the last one past the end */
export function thumbnailAt(thumbnails: readonly ThumbnailImage[], time: number) {
	return (
		thumbnails.find((t) => time >= t.startTime && time < (t.endTime ?? Infinity)) ??
		thumbnails.at(-1)
	);
}

/** Tile `i` of sheets laid out row by row, `columns` x `rows` to a sheet */
function tileInSheets(
	i: number,
	urls: string[],
	layout: { tileWidth: number; tileHeight: number; columns: number; rows: number },
): SpriteTileImage | undefined {
	const perSheet = layout.columns * layout.rows;
	const url = urls[Math.floor(i / perSheet)];
	if (!url) return undefined;
	return {
		url,
		width: layout.tileWidth,
		height: layout.tileHeight,
		coords: {
			x: (i % layout.columns) * layout.tileWidth,
			y: Math.floor((i % perSheet) / layout.columns) * layout.tileHeight,
		},
	};
}

/**
 * One thumbnail per sprite tile, laid out row by row across the sheets. With the sheets of the
 * small tiles, each one has its small tile as the fallback.
 */
export function seekThumbnailTiles(
	sprites: SeekSprites,
	urls: string[],
	smallUrls: string[] = [],
): ThumbnailImage[] {
	if (urls.length === 0) return [];
	return Array.from({ length: sprites.count }, (_, i) => {
		const fallback = sprites.small && tileInSheets(i, smallUrls, sprites.small);
		return {
			...tileInSheets(i, urls, sprites)!,
			startTime: i * sprites.interval,
			endTime: (i + 1) * sprites.interval,
			...(fallback && { fallback }),
		};
	});
}

/** Last playhead position in seconds per export, most recently saved last */
export type StoredPlayheads = Record<string, number>;

// Enough for the exports someone switches between; older entries are dropped so the key doesn't grow forever
export const MAX_STORED_PLAYHEADS = 50;

export function parsePlayheads(raw: string | null): StoredPlayheads {
	try {
		const parsed: unknown = JSON.parse(raw ?? "");
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
		return Object.fromEntries(
			Object.entries(parsed).filter(
				(entry): entry is [string, number] =>
					typeof entry[1] === "number" && Number.isFinite(entry[1]) && entry[1] >= 0,
			),
		);
	} catch {
		return {};
	}
}

/** Stores `seconds` for the export as the newest entry, keeping at most `MAX_STORED_PLAYHEADS`. */
export function withPlayhead(
	stored: StoredPlayheads,
	exportId: string,
	seconds: number,
): StoredPlayheads {
	const entries = [
		...Object.entries(stored).filter(([id]) => id !== exportId),
		[exportId, seconds] as const,
	];
	return Object.fromEntries(entries.slice(-MAX_STORED_PLAYHEADS));
}
