import { thumbnailAt, type ThumbnailImage } from "#lib/components/review/export-view.ts";

/** A click or tap this close to a marker lands on it: a diamond is hard to hit exactly */
export const SNAP_PX = 8;

export type BarTiming = { startFrameIndex: number; durationFrames: number };

/** Position of a frame on the bar, 0 to 1 (the middle of the frame) */
export const barPosition = (frame: number, { startFrameIndex, durationFrames }: BarTiming) =>
	Math.min(1, Math.max(0, (frame - startFrameIndex + 0.5) / durationFrames));

/**
 * The frame a pointer `x` pixels into a bar `width` pixels wide lands on. Within SNAP_PX of a
 * marker it lands on the nearest one.
 */
export function frameAtBarX(
	x: number,
	width: number,
	timing: BarTiming,
	markerFrames: number[] = [],
): number {
	const fraction = width > 0 ? Math.min(1, Math.max(0, x / width)) : 0;
	const offset = Math.min(timing.durationFrames - 1, Math.floor(fraction * timing.durationFrames));
	let target = timing.startFrameIndex + Math.max(0, offset);

	let nearest = SNAP_PX;
	for (const frame of markerFrames) {
		const distance = Math.abs(barPosition(frame, timing) * width - x);
		if (distance <= nearest) {
			nearest = distance;
			target = frame;
		}
	}
	return target;
}

/** The sprite tile showing the video at `seconds`, with its size; past the last tile, the last one */
export function seekTileAt(
	tiles: ThumbnailImage[],
	seconds: number,
): (ThumbnailImage & { width: number; height: number }) | undefined {
	const tile = thumbnailAt(tiles, seconds);
	if (!tile?.width || !tile.height) return undefined;
	return { ...tile, width: tile.width, height: tile.height };
}

/**
 * The part of a tile the picture fills. Tiles keep the proxy's 16:9 (or 9:16) box and letterbox
 * other aspect ratios; cut down to the picture, a tile lines up with the video it stands in for.
 */
export function tilePictureRect(
	tile: { width: number; height: number },
	pictureRatio: number | undefined,
): { x: number; y: number; width: number; height: number } {
	const whole = { x: 0, y: 0, width: tile.width, height: tile.height };
	if (!pictureRatio || !Number.isFinite(pictureRatio) || pictureRatio <= 0) return whole;
	const tileRatio = tile.width / tile.height;
	if (pictureRatio > tileRatio) {
		const height = tile.width / pictureRatio;
		return { x: 0, y: (tile.height - height) / 2, width: tile.width, height };
	}
	const width = tile.height * pictureRatio;
	return { x: (tile.width - width) / 2, y: 0, width, height: tile.height };
}
