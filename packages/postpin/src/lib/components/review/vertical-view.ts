import { TALL_LAYOUT_MAX_ASPECT } from "./export-view.ts";

// ─── The vertical layout: a portrait video on a phone, edge to edge with the controls over it ───

/** When the review is the vertical one: anything else keeps the phone's stacked layout */
export function isVerticalLayout(state: {
	/** Phone-sized window, held upright */
	phonePortrait: boolean;
	/** Width / height of the picture */
	aspect: number | null | undefined;
	/** Screening guests and presenters see no picture of their own */
	screening: boolean;
}): boolean {
	return (
		state.phonePortrait &&
		!state.screening &&
		state.aspect != null &&
		state.aspect > 0 &&
		state.aspect < TALL_LAYOUT_MAX_ASPECT
	);
}

type PlayheadMarker = { id: string; frame: number; duration: number };

/**
 * The marker the chip over the video shows: one the playhead is on (the latest to start, if
 * several), else the last one it passed; none before the first
 */
export function markerAtPlayhead<T extends PlayheadMarker>(markers: T[], frame: number): T | null {
	let passed: T | null = null;
	let on: T | null = null;
	for (const marker of markers) {
		if (marker.frame > frame) continue;
		if (!passed || marker.frame >= passed.frame) passed = marker;
		const covers = frame < marker.frame + Math.max(1, marker.duration);
		if (covers && (!on || marker.frame >= on.frame)) on = marker;
	}
	return on ?? passed;
}

// ─── The marker sheet: drawn up from the bottom like the comments of a short-video app ───

export type SheetSnap = "closed" | "half" | "full";

/** Sheet heights in px for an area this high; full leaves `topGap` free for the header */
export function sheetHeights(areaHeight: number, topGap: number): Record<SheetSnap, number> {
	const full = Math.max(0, areaHeight - topGap);
	return { closed: 0, half: Math.min(full, Math.round(areaHeight * 0.55)), full };
}

/** px per ms: faster than this, a released drag goes on to the next snap in its direction */
export const FLING_VELOCITY = 0.4;

/**
 * Where a released sheet settles: a fling goes on to the next snap in its direction, a slow
 * release to the nearest one
 */
export function settleSheet(
	height: number,
	/** px per ms, positive while the sheet grows */
	velocity: number,
	heights: Record<SheetSnap, number>,
): SheetSnap {
	const snaps = (Object.keys(heights) as SheetSnap[]).sort((a, b) => heights[a] - heights[b]);
	if (Math.abs(velocity) >= FLING_VELOCITY) {
		const ahead =
			velocity > 0
				? snaps.find((snap) => heights[snap] > height)
				: snaps.findLast((snap) => heights[snap] < height);
		if (ahead) return ahead;
	}
	return snaps.reduce((nearest, snap) =>
		Math.abs(heights[snap] - height) < Math.abs(heights[nearest] - height) ? snap : nearest,
	);
}
