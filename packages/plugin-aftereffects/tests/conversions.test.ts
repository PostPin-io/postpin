import { DEFAULT_LABELS } from "@postpin-io/plugin-core/comp";
import { describe, expect, it } from "vitest";
import { labelPalette, parseLabelColor, readLabels } from "../src/ae/labels.ts";
import { toScriptLayer } from "../src/ae/layers.ts";
import { isCompleteMp4 } from "../src/ae/mp4.ts";
import type { Layer, Preferences } from "../src/ae/types.ts";

describe("isCompleteMp4", () => {
	const box = (type: string, size: number) => {
		const bytes = new Uint8Array(size);
		new DataView(bytes.buffer).setUint32(0, size);
		bytes.set(
			[...type].map((c) => c.charCodeAt(0)),
			4,
		);
		return bytes;
	};
	const file = (...boxes: Uint8Array[]) => {
		const bytes = new Uint8Array(boxes.reduce((sum, b) => sum + b.length, 0));
		let offset = 0;
		for (const b of boxes) {
			bytes.set(b, offset);
			offset += b.length;
		}
		return bytes;
	};
	const check = (bytes: Uint8Array) =>
		isCompleteMp4(bytes.length, async (offset, length) => bytes.slice(offset, offset + length));

	it("is complete when the boxes add up and moov and mdat are there", async () => {
		expect(await check(file(box("ftyp", 24), box("mdat", 100), box("moov", 40)))).toBe(true);
	});

	it("isn't while the movie header is missing", async () => {
		expect(await check(file(box("ftyp", 24), box("mdat", 100)))).toBe(false);
	});

	it("isn't while mdat has no size yet or ends past the file", async () => {
		const open = box("mdat", 100);
		new DataView(open.buffer).setUint32(0, 0);
		expect(await check(file(box("ftyp", 24), open))).toBe(false);
		const long = box("mdat", 100);
		new DataView(long.buffer).setUint32(0, 500);
		expect(await check(file(box("ftyp", 24), long, box("moov", 40)))).toBe(false);
	});

	it("reads 64-bit box sizes", async () => {
		const large = box("mdat", 116);
		const view = new DataView(large.buffer);
		view.setUint32(0, 1);
		view.setBigUint64(8, 116n);
		expect(await check(file(box("ftyp", 24), large, box("moov", 40)))).toBe(true);
	});
});

describe("labels", () => {
	it("reads ARGB and RGB colors", () => {
		expect(parseLabelColor('"FFB53838"')).toBe("#b53838");
		expect(parseLabelColor("#E4D84C")).toBe("#e4d84c");
		expect(parseLabelColor("red")).toBeNull();
	});

	it("takes renamed and recolored labels from the preferences", () => {
		const prefs: Preferences = {
			getPrefAsString: (_section, key) =>
				key.startsWith("Label Text") ? (key.endsWith("# 1") ? "Notes" : "Other") : "FF112233",
		};
		const labels = readLabels(prefs)!;
		expect(labels).toHaveLength(16);
		expect(labels[0]).toEqual({ name: "Notes", color: "#112233" });
	});

	it("falls back to the default labels", () => {
		const throwing: Preferences = {
			getPrefAsString: () => {
				throw new Error("unknown pref");
			},
		};
		const palette = labelPalette(throwing);
		expect(palette).toHaveLength(17);
		expect(palette[1]).toMatchObject({ id: "1", name: DEFAULT_LABELS[0]!.name });
		expect(labelPalette(undefined)).toEqual(palette);
	});
});

describe("toScriptLayer", () => {
	const layer = (overrides: Partial<Layer>): Layer => ({
		id: 1,
		name: "Layer",
		matchName: "ADBE AV Layer",
		label: 0,
		enabled: true,
		nullLayer: false,
		adjustmentLayer: false,
		inPoint: 0,
		outPoint: 10,
		startTime: 0,
		stretch: 100,
		...overrides,
	});

	it("reads footage, its file and what it has", () => {
		const footage = {
			id: 7,
			name: "A001.mov",
			typeName: "Footage",
			file: "/media/A001.mov",
			mainSource: {},
			frameRate: 25,
			hasVideo: true,
			hasAudio: true,
		};
		expect(toScriptLayer(layer({ source: footage, audioEnabled: true })).source).toEqual({
			id: 7,
			name: "A001.mov",
			type: "Video",
			file: "/media/A001.mov",
			frameRate: 25,
			hasVideo: true,
			hasAudio: true,
		});
	});

	it("tells comps and solids by what they have, not by their localized typeName", () => {
		const comp = {
			id: 3,
			name: "Pre-comp",
			typeName: "Komposition",
			numLayers: 2,
			frameRate: 25,
		};
		const solid = {
			id: 4,
			name: "Black Solid",
			typeName: "Footage",
			file: null,
			mainSource: { color: [0, 0, 0] },
			frameRate: 0,
			hasVideo: true,
			hasAudio: false,
		};
		expect(toScriptLayer(layer({ source: comp as never })).source?.type).toBe("Composition");
		expect(toScriptLayer(layer({ source: solid })).source?.type).toBe("Solid");
	});

	it("names the kind of layer by its match name, and survives missing AV properties", () => {
		const text = layer({ matchName: "ADBE Text Layer" });
		Object.defineProperty(text, "guideLayer", {
			get() {
				throw new Error("not on this layer");
			},
		});
		const read = toScriptLayer(text);
		expect(read.kind).toBe("TextLayer");
		expect(read.guide).toBe(false);
		expect(read.source).toBeNull();
	});
});
