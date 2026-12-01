import DeltaE from "delta-e";
import { hexToLab } from "@postpin-io/shared/logic/colors";
import type { ColorPalette } from "./bridge";

// used for markers without a category and colors missing from the palette
export const DEFAULT_MARKER_HEX = "#3B82F6";

export { hexToLab };

// Marker colors are palette ids, or hex colors when the host takes any color
export function colorToHex(color: string, palette: ColorPalette) {
	if (palette === "rgb") return color;
	return palette.find((c) => c.id === color)?.hex ?? DEFAULT_MARKER_HEX;
}

export function closestColor(hex: string, palette: ColorPalette) {
	if (palette === "rgb") return hex;
	const lab = hexToLab(hex);
	let best = palette[0]?.id ?? "";
	let bestDistance = Infinity;
	for (const color of palette) {
		const distance = DeltaE.getDeltaE00(lab, hexToLab(color.hex));
		if (distance < bestDistance) {
			best = color.id;
			bestDistance = distance;
		}
	}
	return best;
}
