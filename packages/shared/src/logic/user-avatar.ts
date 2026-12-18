// Every account has a color of its own, worked out from its id: the same on every page and for
// every viewer, for good. Nobody picks or changes it, so it always points to the same person.
// Nothing is stored: the id never changes, so neither does the color.

/** The hue (0–359) of the account with this id: FNV-1a over the id, spread around the circle */
export function userHue(id: string): number {
	let hash = 0x811c9dc5;
	for (let i = 0; i < id.length; i++) {
		hash ^= id.charCodeAt(i);
		hash = Math.imul(hash, 0x01000193);
	}
	return (hash >>> 0) % 360;
}

/**
 * The color for a hue: one lightness and chroma for all, so only the hue tells people apart and
 * white initials on it stay readable (above 4.5:1) in light and dark themes alike.
 */
export const userColor = (hue: number) => `oklch(0.55 0.14 ${hue})`;

/** Two letters for tight spots: "Laurenz Jänsch" → "LJ", "Laurenz" → "LA" */
export function initials(name: string): string {
	const parts = name.trim().split(/\s+/);
	const letters = parts.length > 1 ? parts[0]![0]! + parts[1]![0]! : parts[0]!.slice(0, 2);
	return letters.toUpperCase();
}
