// EffectCraft's side of the comp conversions in plugin-core/src/comp.ts: the script that lists the
// layers and the media timings from the OTIO export. Shapes follow EffectCraft 0.26 (markers.list,
// comp.info, prefs labels, file.exportTimeline).

import type { PaletteColor } from "@postpin-io/plugin-core/bridge";
import {
	buildSnapshot as buildCompSnapshot,
	type CompInfo,
	type MediaTiming,
	type ScriptLayer,
} from "@postpin-io/plugin-core/comp";
import type { FrameRate } from "@postpin-io/shared/types/TimelineSnapshot";

export * from "@postpin-io/plugin-core/comp";

/** The comp's layers as a timeline, see plugin-core/src/comp.ts */
export const buildSnapshot = (
	layers: ScriptLayer[],
	comp: CompInfo,
	rate: FrameRate,
	startFrame: number,
	palette: PaletteColor[],
	mediaTimings: Map<string, MediaTiming> = new Map(),
) =>
	buildCompSnapshot(layers, comp, rate, startFrame, palette, { host: "EffectCraft", mediaTimings });

// ---------------------------------------------------------------------------------------------
// Layers: comp.info has no layer sources, After Effects scripting has
// ---------------------------------------------------------------------------------------------

/** Lists the comp's layers, top of the stack first; `%COMP%` is the comp's item id */
export const LAYERS_SCRIPT = `JSON.stringify((function (c) {
	if (!c) return null;
	var out = [];
	for (var i = 1; i <= c.numLayers; i++) {
		var l = c.layer(i);
		var s = l.source || null;
		var source = null;
		if (s) {
			var file = null;
			try {
				file = s.file ? s.file.fsName : s.mainSource && s.mainSource.file ? s.mainSource.file.fsName : null;
			} catch (e) {}
			source = { id: s.id, name: s.name, type: s.typeName, file: file, frameRate: s.frameRate, hasVideo: s.hasVideo === true, hasAudio: s.hasAudio === true };
		}
		out.push({
			id: l.id, name: l.name, kind: l.constructor ? l.constructor.name : "", label: l.label,
			enabled: l.enabled === true, audioEnabled: l.audioEnabled === true, guide: l.guideLayer === true,
			nullLayer: l.nullLayer === true, adjustment: l.adjustmentLayer === true, timeRemap: l.timeRemapEnabled === true,
			inPoint: l.inPoint, outPoint: l.outPoint, startTime: l.startTime, stretch: l.stretch, source: source
		});
	}
	return out;
})(app.project.itemByID(%COMP%)))`;

// ---------------------------------------------------------------------------------------------
// Media timing from the OTIO export
// ---------------------------------------------------------------------------------------------

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json =>
	!!value && typeof value === "object" && !Array.isArray(value);

/**
 * The footage files' rates and start timecodes from file.exportTimeline (OTIO), by absolute path.
 * EffectCraft's scripting has neither the timecode nor exact NTSC rates. `resolveUrl` turns a
 * target_url (relative to the export's folder) into an absolute path.
 */
export function readMediaTimings(
	otio: unknown,
	resolveUrl: (url: string) => string | null,
): Map<string, MediaTiming> {
	const timings = new Map<string, MediaTiming>();
	const visit = (node: unknown) => {
		if (Array.isArray(node)) {
			node.forEach(visit);
			return;
		}
		if (!isObject(node)) return;
		if (node.OTIO_SCHEMA === "ExternalReference.1" && typeof node.target_url === "string") {
			const file = resolveUrl(node.target_url);
			const meta =
				isObject(node.metadata) && isObject(node.metadata.filmcraft) ? node.metadata.filmcraft : {};
			const info = isObject(meta.info) ? meta.info : {};
			const video = isObject(info.video) ? info.video : null;
			const rate = video && isObject(video.frame_rate) ? video.frame_rate : null;
			const num = Number(rate?.num);
			const den = Number(rate?.den);
			if (file && !timings.has(file) && num > 0 && den > 0) {
				const start = info.start_timecode;
				timings.set(file, {
					frameRate: { fpsNumerator: num, fpsDenominator: den, dropFrame: false },
					startFrame: Number.isInteger(start) ? (start as number) : 0,
				});
			}
		}
		for (const value of Object.values(node)) {
			if (typeof value === "object") visit(value);
		}
	};
	visit(otio);
	return timings;
}
