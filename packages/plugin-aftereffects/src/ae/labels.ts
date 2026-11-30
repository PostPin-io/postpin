// After Effects' labels as PostPin's palette. Users can rename and recolour them, After Effects
// keeps them in its machine independent preferences:
//   "Label Preference Text Section 7"  "Label Text ID 2 # <1–16>"   e.g. "Red"
//   "Label Preference Color Section 5" "Label Color ID 2 # <1–16>"  e.g. "FFB53838" (ARGB)
// Not verified against After Effects (Beta) 27.1 yet: when the preferences can't be read or make
// no sense, the default labels stand in.
import { DEFAULT_LABELS, paletteOf, type PrefLabel } from "@postpin-io/plugin-core/comp";
import type { PaletteColor } from "@postpin-io/plugin-core/bridge";
import type { Preferences } from "./types";

/** "FFB53838" or "B53838" (with or without quotes and #) as "#b53838", else null */
export function parseLabelColor(value: unknown): string | null {
	if (typeof value !== "string") return null;
	const hex = value.replace(/["#\s]/g, "");
	if (/^[0-9a-f]{8}$/i.test(hex)) return `#${hex.slice(2).toLowerCase()}`;
	if (/^[0-9a-f]{6}$/i.test(hex)) return `#${hex.toLowerCase()}`;
	return null;
}

/** Reads the 16 labels; `prefType` is PREFType.PREF_Type_MACHINE_INDEPENDENT */
export function readLabels(prefs: Preferences, prefType?: number): PrefLabel[] | null {
	try {
		const labels: PrefLabel[] = [];
		for (let i = 1; i <= DEFAULT_LABELS.length; i++) {
			const name = prefs.getPrefAsString(
				"Label Preference Text Section 7",
				`Label Text ID 2 # ${i}`,
				prefType,
			);
			const color = parseLabelColor(
				prefs.getPrefAsString(
					"Label Preference Color Section 5",
					`Label Color ID 2 # ${i}`,
					prefType,
				),
			);
			if (typeof name !== "string" || !color) return null;
			labels.push({ name: name.replace(/^"|"$/g, "") || DEFAULT_LABELS[i - 1]!.name, color });
		}
		return labels;
	} catch {
		return null;
	}
}

export function labelPalette(prefs: Preferences | undefined, prefType?: number): PaletteColor[] {
	return paletteOf(prefs ? readLabels(prefs, prefType) : null);
}
