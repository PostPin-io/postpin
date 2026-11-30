// Pure conversions between EffectCraft's control-channel JSON and PostPin's types, no I/O.
// Shapes follow EffectCraft 0.26 (markers.list, comp.info, prefs labels, file.exportTimeline).
//
// EffectCraft counts in comp seconds from the comp's start (0), PostPin in absolute frames: a comp
// whose Start Timecode is 01:00:00:00 at 25 fps starts at frame 90000.

import type { NleMarker, PaletteColor } from "@postpin-io/plugin-core/bridge";
import { parsePostPinData, stringifyPostPinData } from "@postpin-io/plugin-core/customData";
import { formatTimecode } from "@postpin-io/shared/logic/timecode";
import type {
	Clip,
	FrameRate,
	MediaItem,
	TimelineSnapshot,
	Track,
} from "@postpin-io/shared/types/TimelineSnapshot";

// ---------------------------------------------------------------------------------------------
// Frame rates and time
// ---------------------------------------------------------------------------------------------

/**
 * A comp's frame rate as EffectCraft reports it (23.976023976023978) as a fraction: NTSC rates
 * as n/1001, anything else as a whole rate
 */
export function frameRateOf(fps: number, dropFrame = false): FrameRate {
	if (!Number.isFinite(fps) || fps <= 0) {
		throw new Error(`EffectCraft reported a frame rate PostPin can't read: ${fps}`);
	}
	const ntsc = Math.round(fps * 1.001);
	if (Math.abs(fps - ntsc / 1.001) < 1e-3 && Math.abs(fps - ntsc) > 1e-3) {
		return { fpsNumerator: ntsc * 1000, fpsDenominator: 1001, dropFrame };
	}
	return { fpsNumerator: Math.round(fps), fpsDenominator: 1, dropFrame: false };
}

/** The frame a time in seconds falls on. EffectCraft keeps marker times on frames already. */
export const frameAt = (seconds: number, rate: FrameRate) =>
	Math.round((seconds * rate.fpsNumerator) / rate.fpsDenominator);

export const secondsAt = (frame: number, rate: FrameRate) =>
	(frame * rate.fpsDenominator) / rate.fpsNumerator;

// ---------------------------------------------------------------------------------------------
// Labels
// ---------------------------------------------------------------------------------------------

export interface PrefLabel {
	name: string;
	color: string;
}

/** EffectCraft's default labels (prefs.get labels), in label order 1–16 */
export const DEFAULT_LABELS: PrefLabel[] = [
	{ name: "Red", color: "#b53838" },
	{ name: "Yellow", color: "#e4d84c" },
	{ name: "Aqua", color: "#a9cbc7" },
	{ name: "Pink", color: "#e5bcc9" },
	{ name: "Lavender", color: "#a9a9ca" },
	{ name: "Peach", color: "#e7c19e" },
	{ name: "Sea Foam", color: "#b3c7b3" },
	{ name: "Blue", color: "#677de0" },
	{ name: "Green", color: "#4aa44c" },
	{ name: "Purple", color: "#8e2c9a" },
	{ name: "Orange", color: "#e8920d" },
	{ name: "Brown", color: "#7f452a" },
	{ name: "Fuchsia", color: "#f46dd6" },
	{ name: "Cyan", color: "#3da2a5" },
	{ name: "Sandstone", color: "#a89677" },
	{ name: "Dark Green", color: "#1e401e" },
];

/** Label 0, "None": EffectCraft draws such markers in its neutral marker colour */
export const NONE_LABEL = { id: "0", name: "None", hex: "#9a9a9a" };

/**
 * The labels as PostPin's palette. Users can rename and recolour labels in the preferences, so
 * the id is the label's number (what markers.set takes), and name and colour come from the prefs.
 */
export function paletteOf(labels: unknown): PaletteColor[] {
	const valid =
		Array.isArray(labels) &&
		labels.length > 0 &&
		labels.every(
			(label) =>
				label &&
				typeof label.name === "string" &&
				typeof label.color === "string" &&
				/^#[0-9a-f]{6}$/i.test(label.color),
		);
	const list: PrefLabel[] = valid ? labels : DEFAULT_LABELS;
	return [
		NONE_LABEL,
		...list.map((label, i) => ({ id: String(i + 1), name: label.name, hex: label.color })),
	];
}

/** markers.list reports a label by its (possibly renamed) name; the palette id is its number */
export function labelIdOf(name: unknown, palette: PaletteColor[]): string {
	if (typeof name !== "string") return NONE_LABEL.id;
	const lower = name.toLowerCase();
	return palette.find((color) => color.name?.toLowerCase() === lower)?.id ?? NONE_LABEL.id;
}

/** The label number for markers.set; colours outside the palette get None */
export function labelNumberOf(id: string, palette: PaletteColor[]): number {
	return palette.some((color) => color.id === id) ? Number(id) : 0;
}

// ---------------------------------------------------------------------------------------------
// Marker text
// ---------------------------------------------------------------------------------------------

// An EffectCraft marker has one text, its comment, and the Timeline shows its first line. So the
// title is the first line and the description follows after a blank line.

export function toComment(title: string, description: string): string {
	const firstLine = title.replace(/\s*\n\s*/g, " ");
	return description ? `${firstLine}\n\n${description}` : firstLine;
}

export function fromComment(comment: string): { title: string; description: string } {
	const newline = comment.indexOf("\n");
	if (newline < 0) return { title: comment, description: "" };
	return {
		title: comment.slice(0, newline),
		description: comment.slice(newline + 1).replace(/^[ \t]*\n/, ""),
	};
}

// ---------------------------------------------------------------------------------------------
// Marker ids
// ---------------------------------------------------------------------------------------------

// EffectCraft markers have no id, only their index (which changes as markers are added or moved)
// and their time. PostPin keeps its data, with an id it makes up, in a cue point parameter named
// "postpin": {"__postpin": 1, "nleId": "<uuid>", "frame": 120, "id"?: "<PostPin marker id>"}.
// Cue point parameters go nowhere unless the marker also gets a cue point name, and they survive
// moving, saving and the After Effects round trip. Copying a marker copies its parameters, so
// copies share the original's id: the marker closest to the frame last seen keeps it, the others
// get new ids.

export const DATA_PARAM = "postpin";

export interface CuePoint {
	name: string;
	navigation?: boolean;
	params?: [string, string][];
}

export interface ListedMarker {
	/** 0-based, in time order */
	index: number;
	/** comp seconds */
	time: number;
	/** seconds */
	duration: number;
	comment: string;
	label: string;
	cuePoint: CuePoint | null;
}

export function markerDataOf(marker: ListedMarker): string | null {
	const param = marker.cuePoint?.params?.find(([name]) => name === DATA_PARAM);
	return param && parsePostPinData(param[1]) ? param[1] : null;
}

/** The cue point with PostPin's data set, everything else of it kept */
export function cuePointWith(cuePoint: CuePoint | null, data: string): CuePoint {
	const params = (cuePoint?.params ?? []).filter(([name]) => name !== DATA_PARAM);
	return {
		name: cuePoint?.name ?? "",
		navigation: cuePoint?.navigation ?? true,
		params: [...params, [DATA_PARAM, data]],
	};
}

export interface MarkerWithId {
	nleId: string;
	/** PostPin's data, with nleId and frame */
	customData: string;
	/** customData has to be written to the marker */
	changed: boolean;
}

/** Ids for the comp's markers, see the top of this section. `frames` are relative to the comp. */
export function assignMarkerIds(
	markers: { frame: number; data: string | null }[],
	newId: () => string = () => crypto.randomUUID(),
): MarkerWithId[] {
	const parsed = markers.map(({ frame, data }) => {
		const own = data ? parsePostPinData(data) : null;
		return {
			frame,
			data: own ?? {},
			nleId: typeof own?.nleId === "string" ? own.nleId : null,
			lastFrame: typeof own?.frame === "number" ? own.frame : null,
		};
	});

	const copies = new Set<(typeof parsed)[number]>();
	const byId = new Map<string, (typeof parsed)[number][]>();
	for (const m of parsed) {
		if (m.nleId) byId.set(m.nleId, [...(byId.get(m.nleId) ?? []), m]);
	}
	for (const group of byId.values()) {
		if (group.length < 2) continue;
		const lastFrame = group[0]!.lastFrame ?? 0;
		const distance = (m: (typeof parsed)[number]) => Math.abs(m.frame - lastFrame);
		const original = group.reduce((best, m) => (distance(m) < distance(best) ? m : best));
		for (const m of group) if (m !== original) copies.add(m);
	}

	return parsed.map((m) => {
		if (copies.has(m) || !m.nleId) {
			// A copy starts fresh, without the identity it inherited (e.g. a PostPin marker id)
			const nleId = newId();
			const data = copies.has(m) ? {} : m.data;
			return {
				nleId,
				customData: stringifyPostPinData({ ...data, nleId, frame: m.frame }),
				changed: true,
			};
		}
		const changed = m.lastFrame !== m.frame;
		return {
			nleId: m.nleId,
			customData: stringifyPostPinData({ ...m.data, nleId: m.nleId, frame: m.frame }),
			changed,
		};
	});
}

/** The nleIds of markers that already carry one, without assigning any */
export function readMarkerIds(markers: ListedMarker[]): Map<string, ListedMarker> {
	const byId = new Map<string, ListedMarker>();
	for (const marker of markers) {
		const data = markerDataOf(marker);
		const nleId = data ? parsePostPinData(data)?.nleId : null;
		// copies: the first one wins, getMarkers sorts them out on the next read
		if (typeof nleId === "string" && !byId.has(nleId)) byId.set(nleId, marker);
	}
	return byId;
}

/**
 * PostPin's data for a marker the plugin writes: what PostPin sent (its marker id), with the
 * marker's nleId and frame
 */
export function dataForWrite(customData: string | null, nleId: string, frame: number): string {
	const own = customData ? parsePostPinData(customData) : null;
	const { nleId: _, frame: __, ...rest }: Record<string, unknown> = own ?? {};
	return stringifyPostPinData({ ...rest, nleId, frame });
}

/** The nleId PostPin's data brings along (a marker restored from a backup), else null */
export function nleIdOf(customData: string | null): string | null {
	const nleId = customData ? parsePostPinData(customData)?.nleId : null;
	return typeof nleId === "string" ? nleId : null;
}

export function toNleMarker(
	marker: ListedMarker,
	ids: MarkerWithId,
	rate: FrameRate,
	startFrame: number,
	palette: PaletteColor[],
): NleMarker {
	const { title, description } = fromComment(marker.comment);
	return {
		nleId: ids.nleId,
		title,
		description,
		frame: startFrame + frameAt(marker.time, rate),
		duration: frameAt(marker.duration, rate),
		color: labelIdOf(marker.label, palette),
		customData: ids.customData,
	};
}

// ---------------------------------------------------------------------------------------------
// Timeline snapshot: one track per layer
// ---------------------------------------------------------------------------------------------

// A comp has no tracks, only its layer stack, so every layer that renders becomes a track of its
// own with one clip from its In to its Out point, the way the Timeline panel shows it. The layers
// come from LAYERS_SCRIPT (After Effects scripting): comp.info has no layer sources.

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

export interface ScriptLayer {
	id: number;
	name: string;
	/** AVLayer, TextLayer, ShapeLayer, CameraLayer, LightLayer, … */
	kind: string;
	/** label number, 0 = None */
	label: number;
	enabled: boolean;
	audioEnabled: boolean;
	guide: boolean;
	nullLayer: boolean;
	adjustment: boolean;
	timeRemap: boolean;
	/** comp seconds */
	inPoint: number;
	outPoint: number;
	startTime: number;
	/** percent, negative when reversed */
	stretch: number;
	source: {
		id: number;
		name: string;
		/** "Video", "Audio", "Still", "Solid", "Composition", … */
		type: string;
		file: string | null;
		frameRate: number;
		hasVideo: boolean;
		hasAudio: boolean;
	} | null;
}

export interface CompInfo {
	id: number;
	name: string;
	frameRate: number;
	/** seconds */
	duration: number;
}

/** A media file's own rate and the timecode of its first frame, from the OTIO export */
export interface MediaTiming {
	frameRate: FrameRate;
	/** in frames at frameRate */
	startFrame: number;
}

type LayerType = Track["type"];

/** What the layer contributes to the render: its picture, else its sound, else nothing */
export function renderedAs(layer: ScriptLayer): LayerType | null {
	if (layer.guide) return null;
	const source = layer.source;
	const isFootage = !!source && source.type !== "Composition" && source.type !== "Solid";
	const hasPicture =
		layer.kind !== "CameraLayer" &&
		layer.kind !== "LightLayer" &&
		!layer.nullLayer &&
		// footage knows whether it has a picture, the layer's own hasVideo doesn't for audio files
		(!isFootage || source.hasVideo);
	// a track matte's source is switched off, so `enabled` covers it too
	if (hasPicture && layer.enabled) return "video";
	if (layer.audioEnabled && source?.hasAudio) return "audio";
	return null;
}

/** For the clip's metadata: what kind of layer it is, as the Timeline panel would say it */
function layerKind(layer: ScriptLayer): string {
	if (layer.adjustment) return "Adjustment";
	if (layer.kind === "TextLayer") return "Text";
	if (layer.kind === "ShapeLayer") return "Shape";
	if (layer.source?.type === "Composition") return "Composition";
	if (layer.source?.type === "Solid") return "Solid";
	return layer.source ? "Footage" : layer.kind.replace(/Layer$/, "");
}

export function buildSnapshot(
	layers: ScriptLayer[],
	comp: CompInfo,
	rate: FrameRate,
	startFrame: number,
	palette: PaletteColor[],
	mediaTimings: Map<string, MediaTiming> = new Map(),
): TimelineSnapshot {
	const compFrames = frameAt(comp.duration, rate);
	const mediaItems = new Map<string, MediaItem>();
	const timings = new Map<string, MediaTiming>();
	const video: Track[] = [];
	const audio: Track[] = [];
	let end = 0;

	for (const layer of layers) {
		const type = renderedAs(layer);
		if (!type) continue;
		// only the part inside the comp renders
		const first = Math.max(frameAt(Math.min(layer.inPoint, layer.outPoint), rate), 0);
		const last = Math.min(frameAt(Math.max(layer.inPoint, layer.outPoint), rate), compFrames);
		if (last <= first) continue;

		const source = layer.source;
		const file = source?.file ?? null;
		let mediaId: string | null = null;
		let sourceStartFrameIndex: number | null = null;
		const speed = layer.timeRemap || !layer.stretch ? 1 : 100 / layer.stretch;
		if (file && source) {
			const timing =
				timings.get(file) ?? mediaTimings.get(file) ?? mediaTimingOf(source, type, rate);
			timings.set(file, timing);
			if (!mediaItems.has(file)) {
				mediaItems.set(file, {
					id: file,
					name: source.name || file,
					type,
					filePath: file,
					frameRate: timing.frameRate,
					startTimecode: formatTimecode(timing.startFrame, timing.frameRate),
					metadata: {},
				});
			}
			mediaId = file;
			// the source time at the In point; a reversed layer plays from its end
			const sourceSeconds = (secondsAt(first, rate) - layer.startTime) * speed;
			sourceStartFrameIndex = timing.startFrame + frameAt(sourceSeconds, timing.frameRate);
		}

		const color = layer.label > 0 ? palette.find((c) => c.id === String(layer.label)) : undefined;
		const track: Track = {
			id: String(layer.id),
			type,
			name: layer.name,
			clips: [
				{
					id: String(layer.id),
					name: layer.name,
					mediaId,
					startFrameIndex: startFrame + first,
					durationFrameCount: last - first,
					sourceStartFrameIndex,
					speed,
					metadata: {
						layer: layerKind(layer),
						...(layer.timeRemap && { timeRemap: true }),
					},
					color: color ? { name: color.name ?? color.id, hex: color.hex } : null,
				},
			],
		};
		(type === "video" ? video : audio).push(track);
		end = Math.max(end, last);
	}

	return {
		id: String(comp.id),
		name: comp.name,
		// the layer stack lists the top layer first; tracks go from the bottom up, like V1, V2, …
		tracks: [...video.reverse(), ...audio],
		mediaItems: [...mediaItems.values()],
		frameRate: rate,
		startFrameIndex: startFrame,
		// The upload renders the whole comp, so the timeline is as long as the comp
		durationFrameCount: Math.max(end, compFrames),
		metadata: { host: "EffectCraft" },
	};
}

// Without the OTIO export's probe info: the footage's own rate, sound in the comp's
function mediaTimingOf(
	source: NonNullable<ScriptLayer["source"]>,
	type: LayerType,
	compRate: FrameRate,
): MediaTiming {
	if (type === "video" && source.hasVideo && source.frameRate > 0) {
		try {
			return { frameRate: frameRateOf(source.frameRate), startFrame: 0 };
		} catch {
			// fall through to the comp's rate
		}
	}
	return { frameRate: compRate, startFrame: 0 };
}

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
