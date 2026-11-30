import { parsePostPinData } from "@postpin-io/plugin-core/customData";
import { describe, expect, it } from "vitest";
import {
	assignMarkerIds,
	buildSnapshot,
	cuePointWith,
	dataForWrite,
	DEFAULT_LABELS,
	frameAt,
	frameRateOf,
	fromComment,
	labelIdOf,
	labelNumberOf,
	markerDataOf,
	paletteOf,
	readMarkerIds,
	secondsAt,
	toComment,
	readMediaTimings,
	renderedAs,
	toNleMarker,
	type ListedMarker,
	type ScriptLayer,
} from "../../src/adapters/effectcraft/convert.ts";

const marker = (overrides: Partial<ListedMarker> = {}): ListedMarker => ({
	index: 0,
	time: 0,
	duration: 0,
	comment: "",
	label: "None",
	cuePoint: null,
	...overrides,
});

const tagged = (data: object, overrides: Partial<ListedMarker> = {}) =>
	marker({
		cuePoint: {
			name: "",
			navigation: true,
			params: [["postpin", JSON.stringify({ __postpin: 1, ...data })]],
		},
		...overrides,
	});

describe("frameRateOf", () => {
	it.each([
		[25, 25, 1],
		[24, 24, 1],
		[23.976023976023978, 24000, 1001],
		[29.97002997002997, 30000, 1001],
		[59.94005994005994, 60000, 1001],
		[50, 50, 1],
	])("%s fps is %i/%i", (fps, num, den) => {
		const rate = frameRateOf(fps);
		expect([rate.fpsNumerator, rate.fpsDenominator]).toEqual([num, den]);
	});

	it("keeps drop frame for NTSC rates only", () => {
		expect(frameRateOf(29.97002997002997, true).dropFrame).toBe(true);
		expect(frameRateOf(25, true).dropFrame).toBe(false);
	});

	it("refuses rates it can't read", () => {
		expect(() => frameRateOf(0)).toThrow();
		expect(() => frameRateOf(Number.NaN)).toThrow();
	});
});

describe("frames and seconds", () => {
	const rate = frameRateOf(23.976023976023978);

	it("reads EffectCraft's frame-snapped times", () => {
		// 01:00:00:00 at 23.976 is displayStartTime 3603.6
		expect(frameAt(3603.6, rate)).toBe(86400);
		expect(frameAt(1.5015, rate)).toBe(36);
	});

	it("round-trips frames", () => {
		for (const frame of [0, 1, 36, 86400, 123457]) {
			expect(frameAt(secondsAt(frame, rate), rate)).toBe(frame);
		}
	});
});

describe("comments", () => {
	it("puts the title on the first line and the description after a blank line", () => {
		expect(toComment("Fix the logo", "too dark\nat the end")).toBe(
			"Fix the logo\n\ntoo dark\nat the end",
		);
		expect(fromComment("Fix the logo\n\ntoo dark\nat the end")).toEqual({
			title: "Fix the logo",
			description: "too dark\nat the end",
		});
	});

	it("leaves out the blank line without a description", () => {
		expect(toComment("Only a title", "")).toBe("Only a title");
		expect(fromComment("Only a title")).toEqual({ title: "Only a title", description: "" });
	});

	it("keeps a description that starts with a category tag", () => {
		const comment = toComment("Title", "#VFX\n\ncheck the key");
		expect(fromComment(comment)).toEqual({ title: "Title", description: "#VFX\n\ncheck the key" });
	});

	it("reads a comment typed in EffectCraft without a blank line", () => {
		expect(fromComment("first\nsecond")).toEqual({ title: "first", description: "second" });
	});

	it("keeps an untitled marker's description", () => {
		expect(fromComment(toComment("", "just a note"))).toEqual({
			title: "",
			description: "just a note",
		});
	});

	it("keeps the title on one line", () => {
		expect(fromComment(toComment("two\nlines", "")).title).toBe("two lines");
	});
});

describe("labels", () => {
	const palette = paletteOf(DEFAULT_LABELS);

	it("has None and the 16 labels, numbered", () => {
		expect(palette).toHaveLength(17);
		expect(palette[0]).toMatchObject({ id: "0", name: "None" });
		expect(palette[3]).toEqual({ id: "3", name: "Aqua", hex: "#a9cbc7" });
	});

	it("takes renamed and recoloured labels from the prefs", () => {
		const custom = DEFAULT_LABELS.map((label, i) =>
			i === 8 ? { name: "Approved", color: "#00ff00" } : label,
		);
		const own = paletteOf(custom);
		expect(own[9]).toEqual({ id: "9", name: "Approved", hex: "#00ff00" });
		expect(labelIdOf("Approved", own)).toBe("9");
	});

	it("falls back to the default labels when the prefs make no sense", () => {
		expect(paletteOf(null)).toEqual(palette);
		expect(paletteOf([{ name: "Red" }])).toEqual(palette);
	});

	it("maps names to numbers and back", () => {
		expect(labelIdOf("Green", palette)).toBe("9");
		expect(labelIdOf("sea foam", palette)).toBe("7");
		expect(labelIdOf("None", palette)).toBe("0");
		expect(labelIdOf("Unknown", palette)).toBe("0");
		expect(labelNumberOf("9", palette)).toBe(9);
		expect(labelNumberOf("#ff0000", palette)).toBe(0);
	});
});

describe("cue point data", () => {
	it("reads PostPin's data and nothing else", () => {
		expect(markerDataOf(tagged({ nleId: "a" }))).toBe('{"__postpin":1,"nleId":"a"}');
		expect(markerDataOf(marker())).toBeNull();
		expect(
			markerDataOf(marker({ cuePoint: { name: "", params: [["postpin", "not ours"]] } })),
		).toBeNull();
	});

	it("keeps the cue point's own name and parameters", () => {
		const cuePoint = cuePointWith(
			{
				name: "chapter 1",
				navigation: false,
				params: [
					["speaker", "Anna"],
					["postpin", "old"],
				],
			},
			"new",
		);
		expect(cuePoint).toEqual({
			name: "chapter 1",
			navigation: false,
			params: [
				["speaker", "Anna"],
				["postpin", "new"],
			],
		});
	});

	it("starts an empty cue point for a marker without one", () => {
		expect(cuePointWith(null, "x")).toEqual({
			name: "",
			navigation: true,
			params: [["postpin", "x"]],
		});
	});

	it("writes PostPin's marker id along with nleId and frame", () => {
		const data = parsePostPinData(
			dataForWrite('{"__postpin":1,"id":"pp-1","nleId":"stale","frame":3}', "n1", 120),
		);
		expect(data).toEqual({ __postpin: 1, id: "pp-1", nleId: "n1", frame: 120 });
		expect(parsePostPinData(dataForWrite(null, "n2", 0))).toEqual({
			__postpin: 1,
			nleId: "n2",
			frame: 0,
		});
	});
});

describe("assignMarkerIds", () => {
	let counter = 0;
	const newId = () => `new-${++counter}`;
	const data = (fields: object) => JSON.stringify({ __postpin: 1, ...fields });

	it("gives markers without data a new id to write", () => {
		counter = 0;
		const [ids] = assignMarkerIds([{ frame: 10, data: null }], newId);
		expect(ids).toMatchObject({ nleId: "new-1", changed: true });
		expect(parsePostPinData(ids!.customData)).toEqual({ __postpin: 1, nleId: "new-1", frame: 10 });
	});

	it("keeps the id of a marker where it was, without writing", () => {
		const [ids] = assignMarkerIds(
			[{ frame: 10, data: data({ nleId: "a", frame: 10, id: "pp" }) }],
			newId,
		);
		expect(ids).toMatchObject({ nleId: "a", changed: false });
		expect(parsePostPinData(ids!.customData)).toMatchObject({ id: "pp" });
	});

	it("keeps the id of a moved marker and writes its new frame", () => {
		const [ids] = assignMarkerIds([{ frame: 50, data: data({ nleId: "a", frame: 10 }) }], newId);
		expect(ids).toMatchObject({ nleId: "a", changed: true });
		expect(parsePostPinData(ids!.customData)).toMatchObject({ nleId: "a", frame: 50 });
	});

	it("gives copies new ids, the marker closest to the last frame keeps it", () => {
		counter = 0;
		const original = data({ nleId: "a", frame: 10, id: "pp" });
		const ids = assignMarkerIds(
			[
				{ frame: 40, data: original },
				{ frame: 10, data: original },
			],
			newId,
		);
		expect(ids[1]).toMatchObject({ nleId: "a", changed: false });
		expect(ids[0]).toMatchObject({ nleId: "new-1", changed: true });
		// the copy drops the PostPin marker id it inherited
		expect(parsePostPinData(ids[0]!.customData)).toEqual({
			__postpin: 1,
			nleId: "new-1",
			frame: 40,
		});
	});
});

describe("readMarkerIds", () => {
	it("finds tagged markers by id, the first copy wins", () => {
		const a = tagged({ nleId: "a" }, { index: 0 });
		const copy = tagged({ nleId: "a" }, { index: 1 });
		const plain = marker({ index: 2 });
		const byId = readMarkerIds([a, copy, plain]);
		expect([...byId.keys()]).toEqual(["a"]);
		expect(byId.get("a")).toBe(a);
	});
});

describe("toNleMarker", () => {
	it("converts time, duration, text and label", () => {
		const rate = frameRateOf(25);
		const palette = paletteOf(null);
		const nle = toNleMarker(
			marker({ time: 2, duration: 1, comment: "Title\n\nnote", label: "Blue" }),
			{ nleId: "a", customData: '{"__postpin":1}', changed: false },
			rate,
			90000,
			palette,
		);
		expect(nle).toEqual({
			nleId: "a",
			title: "Title",
			description: "note",
			frame: 90050,
			duration: 25,
			color: "8",
			customData: '{"__postpin":1}',
		});
	});
});

describe("buildSnapshot", () => {
	const rate = frameRateOf(23.976023976023978);
	const palette = paletteOf(null);
	const comp = { id: 1, name: "PP Test", frameRate: 23.976023976023978, duration: 8.008 };
	const layer = (overrides: Partial<ScriptLayer>): ScriptLayer => ({
		id: 1,
		name: "Layer",
		kind: "AVLayer",
		label: 0,
		enabled: true,
		audioEnabled: true,
		guide: false,
		nullLayer: false,
		adjustment: false,
		timeRemap: false,
		inPoint: 0,
		outPoint: 8.008,
		startTime: 0,
		stretch: 100,
		source: null,
		...overrides,
	});
	const solid = {
		id: 9,
		name: "BG",
		type: "Solid",
		file: null,
		frameRate: 0,
		hasVideo: true,
		hasAudio: false,
	};
	// The layer stack of EffectCraft 0.26's test comp, top first (read with LAYERS_SCRIPT)
	const layers: ScriptLayer[] = [
		layer({ id: 280, name: "GuideL", guide: true, source: solid }),
		layer({ id: 256, name: "Hidden", enabled: false, source: solid }),
		layer({ id: 199, name: "Cam", kind: "CameraLayer" }),
		layer({ id: 176, name: "Grade", adjustment: true, label: 10, source: solid }),
		layer({ id: 163, name: "Ctrl", nullLayer: true }),
		layer({ id: 94, name: "Logo", kind: "ShapeLayer", label: 8, inPoint: 3.003, outPoint: 7.007 }),
		layer({ id: 55, name: "Titel", kind: "TextLayer", inPoint: 1.001, outPoint: 4.004 }),
		layer({
			id: 27,
			name: "a.wav",
			label: 7,
			outPoint: 5.005,
			source: {
				id: 3,
				name: "a.wav",
				type: "Audio",
				file: "/media/a.wav",
				frameRate: 30,
				hasVideo: false,
				hasAudio: true,
			},
		}),
		layer({
			id: 4,
			name: "clip.mov",
			label: 3,
			inPoint: 2.5025,
			startTime: 2.002,
			source: {
				id: 2,
				name: "clip.mov",
				type: "Video",
				file: "/media/clip.mov",
				frameRate: 25,
				hasVideo: true,
				hasAudio: false,
			},
		}),
	];
	const snapshot = buildSnapshot(layers, comp, rate, 86400, palette);

	it("takes the layers that render, from the bottom of the stack up", () => {
		expect(snapshot.tracks.map((t) => [t.type, t.name])).toEqual([
			["video", "clip.mov"],
			["video", "Titel"],
			["video", "Logo"],
			["video", "Grade"],
			["audio", "a.wav"],
		]);
		expect(snapshot.tracks.every((t) => t.clips.length === 1 && t.id === t.clips[0]!.id)).toBe(
			true,
		);
	});

	it("puts each layer's clip from its In to its Out point, in absolute frames", () => {
		const clip = (name: string) => snapshot.tracks.find((t) => t.name === name)!.clips[0]!;
		expect(clip("Titel")).toMatchObject({
			startFrameIndex: 86424,
			durationFrameCount: 72,
			mediaId: null,
			sourceStartFrameIndex: null,
			metadata: { layer: "Text" },
		});
		expect(clip("Logo")).toMatchObject({
			startFrameIndex: 86472,
			durationFrameCount: 96,
			metadata: { layer: "Shape" },
			color: { name: "Blue", hex: "#677de0" },
		});
		expect(clip("Grade").metadata).toEqual({ layer: "Adjustment" });
		expect(clip("clip.mov")).toMatchObject({
			startFrameIndex: 86460,
			durationFrameCount: 132,
			mediaId: "/media/clip.mov",
			speed: 1,
			color: { name: "Aqua" },
		});
		expect(snapshot).toMatchObject({
			id: "1",
			name: "PP Test",
			startFrameIndex: 86400,
			durationFrameCount: 192,
		});
	});

	it("counts footage sources in their own rate", () => {
		// the In point lies 0.5005 s into the file: 13 frames at 25 fps
		expect(snapshot.tracks[0]!.clips[0]!.sourceStartFrameIndex).toBe(13);
		expect(snapshot.mediaItems).toEqual([
			expect.objectContaining({ id: "/media/a.wav", type: "audio", frameRate: rate }),
			expect.objectContaining({
				id: "/media/clip.mov",
				type: "video",
				frameRate: { fpsNumerator: 25, fpsDenominator: 1, dropFrame: false },
			}),
		]);
	});

	it("takes rates and timecodes from the OTIO export when it has them", () => {
		const timings = new Map([
			["/media/clip.mov", { frameRate: frameRateOf(25), startFrame: 90250 }],
		]);
		const withTc = buildSnapshot(layers, comp, rate, 86400, palette, timings);
		expect(withTc.tracks[0]!.clips[0]!.sourceStartFrameIndex).toBe(90263);
		expect(withTc.mediaItems.find((m) => m.id === "/media/clip.mov")?.startTimecode).toBe(
			"01:00:10:00",
		);
	});

	it("plays stretched layers at their speed, a reversed one backwards", () => {
		const stretched = buildSnapshot(
			[layer({ name: "slow", stretch: 200, source: layers[8]!.source })],
			comp,
			rate,
			0,
			palette,
		);
		expect(stretched.tracks[0]!.clips[0]!.speed).toBe(0.5);
		const reversed = buildSnapshot(
			[
				layer({
					name: "rev",
					stretch: -100,
					inPoint: 0,
					outPoint: 2.002,
					startTime: 2.002,
					source: layers[8]!.source,
				}),
			],
			comp,
			rate,
			0,
			palette,
		);
		expect(reversed.tracks[0]!.clips[0]!).toMatchObject({ speed: -1, sourceStartFrameIndex: 50 });
	});

	it("cuts layers to the comp and leaves out what lies outside", () => {
		const cut = buildSnapshot(
			[
				layer({ name: "long", inPoint: -2, outPoint: 20 }),
				layer({ name: "after", inPoint: 9, outPoint: 12 }),
			],
			comp,
			rate,
			0,
			palette,
		);
		expect(cut.tracks.map((t) => t.name)).toEqual(["long"]);
		expect(cut.tracks[0]!.clips[0]).toMatchObject({ startFrameIndex: 0, durationFrameCount: 192 });
	});

	it("is as long as the comp, also without layers", () => {
		const empty = buildSnapshot(
			[],
			{ ...comp, duration: 10.01 },
			frameRateOf(29.97002997002997),
			0,
			palette,
		);
		expect(empty.tracks).toEqual([]);
		expect(empty.durationFrameCount).toBe(300);
	});
});

describe("renderedAs", () => {
	const base = {
		id: 1,
		name: "",
		kind: "AVLayer",
		label: 0,
		enabled: true,
		audioEnabled: true,
		guide: false,
		nullLayer: false,
		adjustment: false,
		timeRemap: false,
		inPoint: 0,
		outPoint: 1,
		startTime: 0,
		stretch: 100,
		source: null,
	};
	const movie = {
		id: 2,
		name: "m",
		type: "Video",
		file: "/m.mov",
		frameRate: 25,
		hasVideo: true,
		hasAudio: true,
	};

	it("a movie with sound counts as picture, as sound when its video is off", () => {
		expect(renderedAs({ ...base, source: movie })).toBe("video");
		expect(renderedAs({ ...base, enabled: false, source: movie })).toBe("audio");
		expect(renderedAs({ ...base, enabled: false, audioEnabled: false, source: movie })).toBeNull();
	});

	it("guides render nothing, also their sound", () => {
		expect(renderedAs({ ...base, guide: true, source: movie })).toBeNull();
	});
});

describe("readMediaTimings", () => {
	it("reads the files' rates and start timecodes", () => {
		const otio = {
			OTIO_SCHEMA: "Timeline.1",
			tracks: {
				children: [
					{
						children: [
							{
								media_references: {
									DEFAULT_MEDIA: {
										OTIO_SCHEMA: "ExternalReference.1",
										target_url: "clip.mov",
										metadata: {
											filmcraft: {
												info: { start_timecode: 90250, video: { frame_rate: { num: 25, den: 1 } } },
											},
										},
									},
								},
							},
							{
								media_references: {
									DEFAULT_MEDIA: {
										OTIO_SCHEMA: "ExternalReference.1",
										target_url: "a.wav",
										metadata: { filmcraft: { info: { video: null } } },
									},
								},
							},
						],
					},
				],
			},
		};
		const timings = readMediaTimings(otio, (url) => `/media/${url}`);
		expect([...timings.entries()]).toEqual([
			[
				"/media/clip.mov",
				{ frameRate: { fpsNumerator: 25, fpsDenominator: 1, dropFrame: false }, startFrame: 90250 },
			],
		]);
	});
});
