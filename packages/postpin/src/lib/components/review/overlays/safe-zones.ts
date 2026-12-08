import { TALL_LAYOUT_MAX_ASPECT } from "../export-view.ts";

/** Which platform's UI is drawn over a vertical video, to check what it covers */
export type SafeZone = "off" | "instagram" | "tiktok";

/** `short` fits the segmented picker in the player settings */
export const SAFE_ZONES: { value: SafeZone; label: string; short: string }[] = [
	{ value: "off", label: "No overlay", short: "Off" },
	{ value: "instagram", label: "Instagram Reels", short: "Reels" },
	{ value: "tiktok", label: "TikTok", short: "TikTok" },
];

/** Overlays are drawn on a phone screen of this width / height: the platforms' 1080x1920 */
export const SCREEN_ASPECT = 9 / 16;
export const SCREEN = { width: 1080, height: 1920 } as const;

/** In screen pixels (1080x1920) */
export type Rect = { x: number; y: number; width: number; height: number };

/**
 * Where text and faces stay clear of the platform's UI. Neither platform publishes fixed pixels
 * (Meta gives percentages for Reels ads, TikTok downloadable overlays), and the UI moves now and
 * then, so these are deliberately on the safe side. Last checked against current guides: 2026-11.
 */
export const SAFE_AREAS: Record<Exclude<SafeZone, "off">, Rect> = {
	// header ~13% on top, username/caption/audio and the tab bar ~29% at the bottom, actions on the right
	instagram: { x: 60, y: 250, width: 870, height: 1110 },
	// tabs on top, @name/caption/sound and the tab bar at the bottom, a taller action column on the right
	tiktok: { x: 60, y: 220, width: 870, height: 1200 },
};

/** Only portrait pictures get the overlays: a landscape video isn't a Reel */
export const safeZoneAvailable = (aspect: number | null | undefined) =>
	aspect != null && aspect > 0 && aspect < TALL_LAYOUT_MAX_ASPECT;

/** Off → Instagram → TikTok → off */
export function nextSafeZone(zone: SafeZone): SafeZone {
	const index = SAFE_ZONES.findIndex((z) => z.value === zone);
	return SAFE_ZONES[(index + 1) % SAFE_ZONES.length]!.value;
}

export function parseSafeZone(raw: string | null): SafeZone {
	return SAFE_ZONES.some((z) => z.value === raw) ? (raw as SafeZone) : "off";
}
