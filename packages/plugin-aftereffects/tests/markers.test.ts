import { parsePostPinData, stringifyPostPinData } from "@postpin-io/plugin-core/customData";
import { DATA_PARAM, paletteOf } from "@postpin-io/plugin-core/comp";
import type { NleMarker } from "@postpin-io/plugin-core/bridge";
import { describe, expect, it } from "vitest";
import {
	clearMarkers,
	getMarkers,
	removeMarkers,
	setMarker as setMarkerIn,
	type Timing,
} from "../src/ae/markers.ts";
import type { MarkerValue, Property } from "../src/ae/types.ts";

interface Stored {
	comment: string;
	duration: number;
	label: number;
	cuePointName: string;
	eventCuePoint: boolean;
	params: Record<string, string>;
}

const blank = (): Stored => ({
	comment: "",
	duration: 0,
	label: 0,
	cuePointName: "",
	eventCuePoint: false,
	params: {},
});

const stored = (v: MarkerValue): Stored => ({
	comment: v.comment,
	duration: v.duration,
	label: v.label,
	cuePointName: v.cuePointName,
	eventCuePoint: v.eventCuePoint,
	params: v.getParameters(),
});

function value(stored: Stored): MarkerValue {
	let params = { ...stored.params };
	return {
		comment: stored.comment,
		duration: stored.duration,
		label: stored.label,
		cuePointName: stored.cuePointName,
		eventCuePoint: stored.eventCuePoint,
		getParameters: () => ({ ...params }),
		setParameters: (next) => {
			params = { ...next };
			return true;
		},
	};
}

/** comp.markerProperty as After Effects has it: keys in time order, 1-based, one per time */
class FakeMarkers implements Property {
	keys: { time: number; stored: Stored }[] = [];

	get numKeys() {
		return this.keys.length;
	}
	private at(index: number) {
		const key = this.keys[index - 1];
		if (!key) throw new Error(`no key ${index}`);
		return key;
	}
	keyTime(index: number) {
		return this.at(index).time;
	}
	keyValue(index: number) {
		return value(this.at(index).stored);
	}
	addKey(time: number) {
		const same = this.keys.findIndex((key) => key.time === time);
		if (same >= 0) return same + 1;
		const stored = blank();
		this.keys.push({ time, stored });
		this.keys.sort((a, b) => a.time - b.time);
		return this.keys.findIndex((key) => key.stored === stored) + 1;
	}
	setValueAtKey(index: number, v: MarkerValue) {
		this.at(index).stored = stored(v);
	}
	setValueAtTime(time: number, v: MarkerValue) {
		this.setValueAtKey(this.addKey(time), v);
	}
	removeKey(index: number) {
		this.at(index);
		this.keys.splice(index - 1, 1);
	}

	/** a marker as the user adds it in After Effects */
	add(time: number, stored: Partial<Stored> = {}) {
		const index = this.addKey(time);
		this.keys[index - 1]!.stored = { ...this.keys[index - 1]!.stored, ...stored };
	}
	idAt(index: number) {
		const data = this.keys[index - 1]!.stored.params[DATA_PARAM];
		return data ? parsePostPinData(data)?.nleId : undefined;
	}
}

// 25 fps, Start Timecode 01:00:00:00
const timing: Timing = {
	rate: { fpsNumerator: 25, fpsDenominator: 1, dropFrame: false },
	startFrame: 90000,
};
const palette = paletteOf(null);
const ids = (...list: string[]) => {
	const queue = [...list];
	return () => queue.shift()!;
};

const nleMarker = (overrides: Partial<NleMarker>): NleMarker => ({
	nleId: null,
	title: "Note",
	description: "",
	frame: 90000,
	color: "1",
	customData: null,
	...overrides,
});

describe("getMarkers", () => {
	it("reads the comp markers and gives them ids, as one write of their data", () => {
		const markers = new FakeMarkers();
		markers.add(2, { comment: "Cut here\n\nToo long", label: 9, duration: 1 });
		markers.add(0.48, { comment: "Start", cuePointName: "chapter", params: { other: "x" } });

		const list = getMarkers(markers, timing, palette, ids("a", "b"));

		expect(
			list.map((m) => [m.nleId, m.title, m.description, m.frame, m.duration, m.color]),
		).toEqual([
			["a", "Start", "", 90012, 0, "0"],
			["b", "Cut here", "Too long", 90050, 25, "9"],
		]);
		expect(markers.idAt(1)).toBe("a");
		expect(markers.idAt(2)).toBe("b");
		// the user's own cue point stays
		expect(markers.keys[0]!.stored.cuePointName).toBe("chapter");
		expect(markers.keys[0]!.stored.params.other).toBe("x");
	});

	it("keeps ids on the next read", () => {
		const markers = new FakeMarkers();
		markers.add(1);
		getMarkers(markers, timing, palette, ids("a"));
		expect(getMarkers(markers, timing, palette, ids("never"))[0]!.nleId).toBe("a");
	});
});

// new MarkerValue(comment) + setValueAtTime, and addKey where After Effects has no constructor
describe.each([
	["with the MarkerValue constructor", (comment: string) => value({ ...blank(), comment })],
	["with addKey", undefined],
])("setMarker %s", (_, createValue) => {
	const setMarker = (
		markers: Property,
		marker: NleMarker,
		timing: Timing,
		palette: ReturnType<typeof paletteOf>,
		newId?: () => string,
	) => setMarkerIn(markers, marker, timing, palette, { newId, createValue });

	it("adds a new marker with its text, label, length and PostPin's data", () => {
		const markers = new FakeMarkers();
		const result = setMarker(
			markers,
			nleMarker({
				title: "Grade",
				description: "warmer",
				frame: 90025,
				duration: 50,
				color: "8",
				customData: stringifyPostPinData({ id: "pp-1" }),
			}),
			timing,
			palette,
			ids("new"),
		);

		expect(result).toEqual({ nleId: "new" });
		expect(markers.keys).toHaveLength(1);
		const { time, stored } = markers.keys[0]!;
		expect(time).toBe(1);
		expect(stored.comment).toBe("Grade\n\nwarmer");
		expect(stored.label).toBe(8);
		expect(stored.duration).toBe(2);
		expect(parsePostPinData(stored.params[DATA_PARAM]!)).toMatchObject({
			id: "pp-1",
			nleId: "new",
			frame: 25,
		});
	});

	it("updates a marker in place", () => {
		const markers = new FakeMarkers();
		markers.add(1, { comment: "Old", duration: 3 });
		const [read] = getMarkers(markers, timing, palette, ids("a"));

		setMarker(
			markers,
			{ ...read!, title: "New", color: "2", duration: undefined },
			timing,
			palette,
		);

		expect(markers.keys).toHaveLength(1);
		expect(markers.keys[0]!.stored).toMatchObject({ comment: "New", label: 2, duration: 3 });
		expect(markers.idAt(1)).toBe("a");
	});

	it("moves a marker by adding it at its new time and removing the old one", () => {
		const markers = new FakeMarkers();
		markers.add(1, { comment: "Before" });
		markers.add(2, { comment: "Moves" });
		markers.add(3, { comment: "After" });
		const read = getMarkers(markers, timing, palette, ids("a", "b", "c"));

		// to the front, then to the back
		setMarker(markers, { ...read[1]!, frame: 90000 }, timing, palette);
		expect(markers.keys.map((k) => [k.time, k.stored.comment])).toEqual([
			[0, "Moves"],
			[1, "Before"],
			[3, "After"],
		]);
		setMarker(markers, { ...read[1]!, frame: 90100 }, timing, palette);
		expect(markers.keys.map((k) => [k.time, k.stored.comment])).toEqual([
			[1, "Before"],
			[3, "After"],
			[4, "Moves"],
		]);
		expect(markers.idAt(3)).toBe("b");
	});

	it("refuses a frame another marker is on, and frames before the comp", () => {
		const markers = new FakeMarkers();
		markers.add(1, { comment: "Taken" });

		expect(setMarker(markers, nleMarker({ frame: 90025 }), timing, palette).error).toMatch(
			/same frame/,
		);
		expect(setMarker(markers, nleMarker({ frame: 89999 }), timing, palette).error).toMatch(
			/before the start/,
		);
		expect(markers.keys.map((k) => k.stored.comment)).toEqual(["Taken"]);
	});

	it("takes the id a restored marker brings along, unless another marker has it", () => {
		const markers = new FakeMarkers();
		markers.add(1);
		getMarkers(markers, timing, palette, ids("taken"));
		const restore = (nleId: string, frame: number) =>
			setMarker(
				markers,
				nleMarker({ frame, customData: stringifyPostPinData({ nleId }) }),
				timing,
				palette,
				ids("fresh"),
			);

		expect(restore("own", 90050)).toEqual({ nleId: "own" });
		expect(restore("taken", 90075)).toEqual({ nleId: "fresh" });
	});
});

describe("removing markers", () => {
	it("removes the markers with these ids and skips unknown ones", () => {
		const markers = new FakeMarkers();
		for (const time of [1, 2, 3, 4]) markers.add(time, { comment: String(time) });
		getMarkers(markers, timing, palette, ids("a", "b", "c", "d"));

		removeMarkers(markers, ["d", "b", "gone"], palette);

		expect(markers.keys.map((k) => k.stored.comment)).toEqual(["1", "3"]);
	});

	it("clears all", () => {
		const markers = new FakeMarkers();
		markers.add(1);
		markers.add(2);
		clearMarkers(markers);
		expect(markers.numKeys).toBe(0);
	});
});
