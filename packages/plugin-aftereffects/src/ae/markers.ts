// Comp markers as PostPin's markers. The marker text, the ids and PostPin's data work as in
// EffectCraft (plugin-core/src/comp.ts): the title is the comment's first line, and PostPin's
// data with the marker's id sits in the cue point parameter "postpin".
//
// A marker is a key of comp.markerProperty, found by its index (1-based, in time order). A key
// can't move: moving a marker adds it at the new time and removes the old one. New markers are
// built as a MarkerValue and set at their time, as Adobe's Frame.io panel does; without the
// MarkerValue constructor, addKey adds an empty one that gets the values afterwards.

import type { NleMarker, PaletteColor, SetMarkerResult } from "@postpin-io/plugin-core/bridge";
import {
	assignMarkerIds,
	cuePointWith,
	dataForWrite,
	frameAt,
	labelNumberOf,
	markerDataOf,
	nleIdOf,
	readMarkerIds,
	secondsAt,
	toComment,
	toNleMarker,
	type CuePoint,
	type ListedMarker,
} from "@postpin-io/plugin-core/comp";
import type { FrameRate } from "@postpin-io/shared/types/TimelineSnapshot";
import type { MarkerValue, Property } from "./types";

/** A comp marker; `index` is After Effects' 1-based key index */
export type CompMarker = ListedMarker;

function cuePointOf(value: MarkerValue): CuePoint | null {
	const params = Object.entries(value.getParameters() ?? {});
	if (!value.cuePointName && params.length === 0) return null;
	return { name: value.cuePointName ?? "", navigation: !value.eventCuePoint, params };
}

/** The label's name, for labelIdOf in toNleMarker */
const labelName = (label: number, palette: PaletteColor[]) =>
	palette.find((color) => color.id === String(label))?.name ?? "None";

export function listMarkers(markers: Property, palette: PaletteColor[]): CompMarker[] {
	const list: CompMarker[] = [];
	for (let index = 1; index <= markers.numKeys; index++) {
		const value = markers.keyValue(index);
		list.push({
			index,
			time: markers.keyTime(index),
			duration: value.duration,
			comment: value.comment,
			label: labelName(value.label, palette),
			cuePoint: cuePointOf(value),
		});
	}
	return list;
}

interface Fields {
	comment?: string;
	label?: number;
	duration?: number;
	cuePoint: CuePoint;
}

function fill(value: MarkerValue, fields: Fields) {
	if (fields.comment !== undefined) value.comment = fields.comment;
	if (fields.label !== undefined) value.label = fields.label;
	if (fields.duration !== undefined) value.duration = fields.duration;
	value.cuePointName = fields.cuePoint.name;
	value.eventCuePoint = fields.cuePoint.navigation === false;
	value.setParameters(Object.fromEntries(fields.cuePoint.params ?? []));
}

function write(markers: Property, index: number, fields: Fields) {
	const value = markers.keyValue(index);
	fill(value, fields);
	markers.setValueAtKey(index, value);
}

export interface Timing {
	rate: FrameRate;
	/** absolute frame of the comp's start */
	startFrame: number;
}

/** The comp's markers; markers without an id or with a stale frame get their data written first */
export function getMarkers(
	markers: Property,
	timing: Timing,
	palette: PaletteColor[],
	newId?: () => string,
): NleMarker[] {
	const listed = listMarkers(markers, palette);
	const ids = assignMarkerIds(
		listed.map((marker) => ({
			frame: frameAt(marker.time, timing.rate),
			data: markerDataOf(marker),
		})),
		newId,
	);
	// writing the data doesn't move a marker, so every index stays right
	listed.forEach((marker, i) => {
		if (!ids[i]!.changed) return;
		write(markers, marker.index, {
			cuePoint: cuePointWith(marker.cuePoint, ids[i]!.customData),
		});
	});
	return listed.map((marker, i) =>
		toNleMarker(marker, ids[i]!, timing.rate, timing.startFrame, palette),
	);
}

const halfFrame = (rate: FrameRate) => rate.fpsDenominator / rate.fpsNumerator / 2;

/** The marker at this time (within half a frame), if there is one */
function markerAt(listed: CompMarker[], time: number, rate: FrameRate) {
	return listed.find((marker) => Math.abs(marker.time - time) < halfFrame(rate));
}

/** The index of the key at this time (within half a frame), or null */
function indexAt(markers: Property, time: number, rate: FrameRate): number | null {
	for (let index = 1; index <= markers.numKeys; index++) {
		if (Math.abs(markers.keyTime(index) - time) < halfFrame(rate)) return index;
	}
	return null;
}

export interface SetMarkerOptions {
	newId?: () => string;
	/** new MarkerValue(comment), when After Effects has the constructor */
	createValue?: (comment: string) => MarkerValue;
}

/** Writes one marker, see NleBridge.setMarkers */
export function setMarker(
	markers: Property,
	marker: NleMarker,
	timing: Timing,
	palette: PaletteColor[],
	{ newId = () => crypto.randomUUID(), createValue }: SetMarkerOptions = {},
): SetMarkerResult {
	try {
		const frame = marker.frame - timing.startFrame;
		if (frame < 0) throw new Error("The marker is before the start of the composition");
		const listed = listMarkers(markers, palette);
		const byId = readMarkerIds(listed);
		const existing = marker.nleId ? byId.get(marker.nleId) : undefined;
		// A marker restored from a backup brings its id, unless another marker has it
		const ownId = nleIdOf(marker.customData);
		const nleId = existing ? marker.nleId! : ownId && !byId.has(ownId) ? ownId : newId();
		const time = secondsAt(frame, timing.rate);
		const fields: Fields = {
			comment: toComment(marker.title, marker.description),
			label: labelNumberOf(marker.color, palette),
			duration:
				marker.duration !== undefined
					? secondsAt(marker.duration, timing.rate)
					: (existing?.duration ?? 0),
			cuePoint: cuePointWith(
				existing?.cuePoint ?? null,
				dataForWrite(marker.customData ?? (existing ? markerDataOf(existing) : null), nleId, frame),
			),
		};

		const there = markerAt(listed, time, timing.rate);
		if (existing && there === existing) {
			write(markers, existing.index, fields);
			return { nleId };
		}
		// After Effects keeps one marker per time
		if (there) throw new Error("Another marker in After Effects is on the same frame");
		if (createValue) {
			const value = createValue(fields.comment ?? "");
			fill(value, fields);
			markers.setValueAtTime(time, value);
		} else {
			write(markers, markers.addKey(time), fields);
		}
		if (indexAt(markers, time, timing.rate) === null) {
			throw new Error("After Effects didn't add the marker");
		}
		if (existing) {
			// the new marker is in place, the old one goes; found by its time, its index may have moved
			const old = indexAt(markers, existing.time, timing.rate);
			if (old !== null) markers.removeKey(old);
		}
		return { nleId };
	} catch (err) {
		return { nleId: null, error: err instanceof Error ? err.message : String(err) };
	}
}

/** Deletes the markers with these ids, the last one first so the others keep their index */
export function removeMarkers(markers: Property, nleIds: string[], palette: PaletteColor[]) {
	const byId = readMarkerIds(listMarkers(markers, palette));
	const indices = nleIds.flatMap((nleId) => byId.get(nleId)?.index ?? []).sort((a, b) => b - a);
	for (const index of indices) markers.removeKey(index);
}

export function clearMarkers(markers: Property) {
	for (let index = markers.numKeys; index >= 1; index--) markers.removeKey(index);
}
