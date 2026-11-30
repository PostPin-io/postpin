// The comp's layers in the shape plugin-core's buildSnapshot reads (the same EffectCraft's script
// produces)
import type { ScriptLayer } from "@postpin-io/plugin-core/comp";
import type { CompItem, FootageItem, Layer } from "./types";

const KINDS: Record<string, string> = {
	"ADBE AV Layer": "AVLayer",
	"ADBE Text Layer": "TextLayer",
	"ADBE Vector Layer": "ShapeLayer",
	"ADBE Camera Layer": "CameraLayer",
	"ADBE Light Layer": "LightLayer",
};

/** A layer property that only some kinds of layers have: undefined instead of throwing */
function maybe<T>(read: () => T): T | undefined {
	try {
		return read();
	} catch {
		return undefined;
	}
}

function sourceOf(layer: Layer): ScriptLayer["source"] {
	const source = maybe(() => layer.source);
	if (!source) return null;
	// typeName is in the UI language, so the kind of source comes from what it has
	if (typeof (source as CompItem).numLayers === "number") {
		const comp = source as CompItem;
		return {
			id: comp.id,
			name: comp.name,
			type: "Composition",
			file: null,
			frameRate: comp.frameRate,
			hasVideo: true,
			hasAudio: true,
		};
	}
	const footage = source as FootageItem;
	const main = maybe(() => footage.mainSource);
	const solid = !!main && Array.isArray(main.color);
	return {
		id: footage.id,
		name: footage.name,
		type: solid ? "Solid" : main?.isStill ? "Still" : footage.hasVideo ? "Video" : "Audio",
		file: solid ? null : (maybe(() => footage.file) ?? null),
		frameRate: footage.frameRate,
		hasVideo: footage.hasVideo === true,
		hasAudio: footage.hasAudio === true,
	};
}

export function toScriptLayer(layer: Layer): ScriptLayer {
	return {
		id: layer.id,
		name: layer.name,
		kind: KINDS[layer.matchName] ?? "Layer",
		label: layer.label,
		enabled: layer.enabled === true,
		audioEnabled: maybe(() => layer.audioEnabled) === true,
		guide: maybe(() => layer.guideLayer) === true,
		nullLayer: layer.nullLayer === true,
		adjustment: layer.adjustmentLayer === true,
		timeRemap: maybe(() => layer.timeRemapEnabled) === true,
		inPoint: layer.inPoint,
		outPoint: layer.outPoint,
		startTime: layer.startTime,
		stretch: layer.stretch,
		source: sourceOf(layer),
	};
}

/** The comp's layers, top of the stack first */
export function listLayers(comp: CompItem): ScriptLayer[] {
	const layers: ScriptLayer[] = [];
	for (let i = 1; i <= comp.numLayers; i++) layers.push(toScriptLayer(comp.layer(i)));
	return layers;
}
