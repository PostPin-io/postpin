import type { NleMarker } from "@postpin-io/plugin-core/bridge";
import { describe, expect, it } from "vitest";
import {
	buildSnapshot,
	colorOf,
	DEFAULT_MARKER_COLOR,
	parseFrameRate,
	planMarkerWrite,
	previewArgs,
	previewRange,
	timingOf,
	toNleMarker,
	type FileMarker,
	type InspectedClip,
	type InspectedSession,
	type InspectedTrack,
	type VideoList,
} from "../../src/adapters/soundcraft/convert.ts";

const SR = 48000;
// 01:00:00:00 at 25 fps
const HOUR = 3600 * SR;

const session = (overrides: Partial<InspectedSession> = {}): InspectedSession => ({
	name: "Reel 1",
	path: "/Mix/Reel 1/Reel 1.scsession",
	sample_rate: SR,
	frame_rate: "25",
	length_samples: 60 * SR,
	markers: [],
	tracks: [],
	sources: [{ id: 2, name: "Dialog", path: "Audio Files/Dialog.wav" }],
	...overrides,
});

const clip = (overrides: Partial<InspectedClip> = {}): InspectedClip => ({
	id: 10,
	name: "Clip",
	start: 0,
	length: 10 * SR,
	offset: 0,
	muted: false,
	...overrides,
});

const track = (overrides: Partial<InspectedTrack> = {}): InspectedTrack => ({
	id: 1,
	name: "Track",
	kind: "audio",
	inactive: false,
	clips: [],
	...overrides,
});

const fileMarker = (overrides: Partial<FileMarker> = {}): FileMarker => ({
	id: 7,
	number: 1,
	name: "Fix",
	kind: "Marker",
	start: SR,
	end: SR,
	comments: "louder",
	color: null,
	...overrides,
});

const nleMarker = (overrides: Partial<NleMarker> = {}): NleMarker => ({
	nleId: null,
	title: "Fix",
	description: "louder",
	frame: 90_025,
	color: "#ff0000",
	customData: null,
	...overrides,
});

const MOVIE: VideoList = {
	videos: [{ id: 38, name: "Reel 1.mov", path: "/Picture/Reel 1.mov", width: 1920, height: 1080 }],
};

describe("parseFrameRate", () => {
	it.each([
		["25", 25, 1, false],
		["24", 24, 1, false],
		["23.976", 24000, 1001, false],
		["29.97", 30000, 1001, false],
		["29.97 Drop", 30000, 1001, true],
		["59.94 Drop", 60000, 1001, true],
		["119.88", 120000, 1001, false],
		["100", 100, 1, false],
	])("%s", (text, fpsNumerator, fpsDenominator, dropFrame) => {
		expect(parseFrameRate(text)).toEqual({ fpsNumerator, fpsDenominator, dropFrame });
	});

	it("refuses what it doesn't know", () => {
		expect(() => parseFrameRate("12.5")).toThrow(/12.5/);
		expect(() => parseFrameRate("Fps30")).toThrow();
	});
});

describe("timingOf", () => {
	it("counts absolute frames from the session start", () => {
		const timing = timingOf(session(), HOUR);
		expect(timing.startFrame).toBe(90_000);
		expect(timing.frameAt(0)).toBe(90_000);
		expect(timing.frameAt(SR)).toBe(90_025);
		expect(timing.samplesAt(90_025)).toBe(SR);
	});

	it("counts frames, not seconds, at 29.97 (as SoundCraft's timecode does)", () => {
		// SoundCraft's session start for 01:00:00:00 at 29.97 non-drop and drop
		expect(timingOf(session({ frame_rate: "29.97" }), 172_972_800).startFrame).toBe(108_000);
		const drop = timingOf(session({ frame_rate: "29.97 Drop" }), 172_799_828);
		// 01:00:00;00 is frame 107892, the start is a fraction of a sample after it
		expect(drop.startFrame).toBe(107_892);
		expect(drop.frameAt(drop.samplesAt(107_900))).toBe(107_900);
	});

	it("starts at frame 0 with the session start at 00:00:00:00", () => {
		expect(Object.is(timingOf(session(), 0).startFrame, 0)).toBe(true);
	});

	it("starts at the next whole frame when the session start is between frames", () => {
		const timing = timingOf(session(), HOUR + 100);
		expect(timing.startFrame).toBe(90_001);
		expect(timing.samplesAt(timing.startFrame)).toBe(1920 - 100);
	});
});

describe("toNleMarker", () => {
	const timing = timingOf(session(), HOUR);

	it("reads a marker with its comments and colour", () => {
		expect(toNleMarker(fileMarker({ color: [255, 128, 0] }), timing)).toEqual({
			nleId: "7",
			title: "Fix",
			description: "louder",
			frame: 90_025,
			duration: 0,
			color: "#ff8000",
			customData: null,
		});
	});

	it("reads a selection as a range, and no colour as SoundCraft's default", () => {
		const marker = toNleMarker(fileMarker({ kind: "Selection", end: 3 * SR }), timing);
		expect(marker.duration).toBe(50);
		expect(marker.color).toBe(DEFAULT_MARKER_COLOR);
	});
});

describe("colorOf", () => {
	it("gives SoundCraft RGB, and null for its default colour", () => {
		expect(colorOf("#FF8000")).toEqual([255, 128, 0]);
		expect(colorOf(DEFAULT_MARKER_COLOR.toUpperCase())).toBeNull();
		expect(colorOf("Green")).toBeNull();
	});
});

describe("planMarkerWrite", () => {
	const timing = timingOf(session(), HOUR);
	const params = { name: "Fix", comments: "louder", at: SR, color: [255, 0, 0] };

	it("adds a new marker as a point, or a range as a selection", () => {
		expect(planMarkerWrite(nleMarker(), undefined, timing)).toEqual({
			add: { name: "Fix", kind: "marker", at: SR },
			params,
			replaces: null,
		});
		expect(planMarkerWrite(nleMarker({ duration: 50 }), undefined, timing)).toEqual({
			add: { name: "Fix", kind: "selection", start: SR, end: 3 * SR },
			params,
			replaces: null,
		});
	});

	it("edits (and moves) a marker of the same kind and length", () => {
		const point = fileMarker({ start: 5 * SR, end: 5 * SR });
		expect(planMarkerWrite(nleMarker({ duration: 0 }), point, timing)).toEqual({
			edit: 7,
			params,
		});
		const range = fileMarker({ kind: "Selection", start: 5 * SR, end: 7 * SR });
		expect(planMarkerWrite(nleMarker({ duration: 50 }), range, timing)).toEqual({
			edit: 7,
			params,
		});
		// no duration: the location keeps its kind and length
		expect(planMarkerWrite(nleMarker(), range, timing)).toEqual({ edit: 7, params });
	});

	it("replaces a location whose kind or length changes, SoundCraft can't edit those", () => {
		const range = fileMarker({ kind: "Selection", start: SR, end: 2 * SR });
		expect(planMarkerWrite(nleMarker({ duration: 50 }), range, timing)).toMatchObject({
			add: { kind: "selection", start: SR, end: 3 * SR },
			replaces: 7,
		});
		expect(planMarkerWrite(nleMarker({ duration: 0 }), range, timing)).toMatchObject({
			add: { kind: "marker", at: SR },
			replaces: 7,
		});
	});

	it("refuses a marker before the session start", () => {
		expect(() => planMarkerWrite(nleMarker({ frame: 89_999 }), undefined, timing)).toThrow(
			/before the start/,
		);
	});
});

describe("previewRange", () => {
	const timing = timingOf(session(), HOUR);
	const MOVIES: VideoList = {
		videos: [
			...MOVIE.videos,
			{ id: 39, name: "Insert.mov", path: "/Picture/Insert.mov", width: 1280, height: 720 },
		],
	};

	it("spans the video clips, with where each starts in its movie", () => {
		const video = track({
			kind: "video",
			clips: [
				clip({ start: 2 * SR, length: 10 * SR, offset: 5 * SR, video: 38 }),
				clip({ start: 15 * SR, length: 7 * SR, offset: 0, video: 38 }),
			],
		});
		expect(previewRange(session({ tracks: [video] }), MOVIE, timing)).toEqual({
			startFrame: 90_050,
			endFrame: 90_550,
			start: 2 * SR,
			end: 22 * SR,
			width: 1920,
			height: 1080,
			clips: [
				{ path: "/Picture/Reel 1.mov", in: 5, at: 0, duration: 10 },
				{ path: "/Picture/Reel 1.mov", in: 0, at: 13, duration: 7 },
			],
		});
	});

	it("puts the top track over the ones below, and takes its size", () => {
		const tracks = [
			track({ id: 1, kind: "video", clips: [clip({ start: 4 * SR, length: SR, video: 39 })] }),
			track({ id: 2, kind: "video", clips: [clip({ length: 10 * SR, video: 38 })] }),
		];
		const range = previewRange(session({ tracks }), MOVIES, timing);
		expect(range.clips.map((c) => c.path)).toEqual(["/Picture/Reel 1.mov", "/Picture/Insert.mov"]);
		expect([range.width, range.height]).toEqual([1280, 720]);
	});

	it("starts at the first whole frame, a clip a bit before it starts later in its movie", () => {
		const video = track({ kind: "video", clips: [clip({ start: 100, offset: 0, video: 38 })] });
		const range = previewRange(session({ tracks: [video] }), MOVIE, timing);
		expect(range.startFrame).toBe(90_001);
		expect(range.start).toBe(1920);
		expect(range.clips[0].in).toBeCloseTo((1920 - 100) / SR);
		expect(range.clips[0].at).toBe(0);
	});

	it("leaves out muted clips and inactive tracks", () => {
		const tracks = [
			track({ kind: "video", inactive: true, clips: [clip({ video: 38 })] }),
			track({
				kind: "video",
				clips: [clip({ muted: true, video: 38 }), clip({ start: SR, video: 38 })],
			}),
		];
		const range = previewRange(session({ tracks }), MOVIE, timing);
		expect(range.startFrame).toBe(90_025);
		expect(range.clips).toHaveLength(1);
	});

	it("is the whole session on black without video", () => {
		expect(previewRange(session(), { videos: [] }, timing)).toEqual({
			startFrame: 90_000,
			endFrame: 91_500,
			start: 0,
			end: 60 * SR,
			width: 1920,
			height: 1080,
			clips: [],
		});
	});
});

describe("previewArgs", () => {
	it("puts the picture together with the mix, in the session rate and timecode", () => {
		const timing = timingOf(session({ frame_rate: "29.97" }), 172_972_800);
		const args = previewArgs(
			{
				startFrame: 108_000,
				endFrame: 108_300,
				start: 0,
				end: 0,
				width: 1920,
				height: 1080,
				clips: [{ path: "/m.mov", in: 1.5, at: 0, duration: 10 }],
			},
			timing,
			"/mix.wav",
			"/out.mp4",
			["-v", "error"],
		);
		const after = (flag: string) => args[args.indexOf(flag) + 1];
		expect(args.slice(0, 2)).toEqual(["-v", "error"]);
		expect(args.filter((_, i) => args[i - 1] === "-i")).toEqual(["/m.mov", "/mix.wav"]);
		expect(after("-filter_complex")).toMatch(/^color=c=black:s=1920x1080:r=30000\/1001:/);
		// the output's length, after the clip's
		expect(Number(args[args.lastIndexOf("-t") + 1])).toBeCloseTo(300 / (30000 / 1001), 5);
		expect(after("-timecode")).toBe("01:00:00:00");
		expect(args.at(-1)).toBe("/out.mp4");
	});
});

describe("buildSnapshot", () => {
	it("has the video and audio tracks with their clips and files", () => {
		const s = session({
			tracks: [
				track({ id: 3, name: "Dialog", clips: [clip({ id: 4, start: 2 * SR, source: 2 })] }),
				track({ id: 5, name: "Aux", kind: "aux" }),
				track({
					id: 6,
					name: "Picture",
					kind: "video",
					clips: [clip({ id: 9, length: 30 * SR, offset: SR, video: 38 })],
				}),
				track({
					id: 8,
					name: "Keys",
					kind: "instrument",
					clips: [clip({ id: 11, offset: undefined })],
				}),
			],
		});
		const timing = timingOf(s, HOUR);
		const snapshot = buildSnapshot(s, MOVIE, timing, previewRange(s, MOVIE, timing));
		expect(snapshot.id).toBe("/Mix/Reel 1/Reel 1.scsession");
		expect(snapshot.startFrameIndex).toBe(90_000);
		expect(snapshot.durationFrameCount).toBe(750);
		expect(snapshot.tracks.map((t) => [t.name, t.type])).toEqual([
			["Picture", "video"],
			["Dialog", "audio"],
			["Keys", "audio"],
		]);
		expect(snapshot.tracks[0].clips[0]).toMatchObject({
			mediaId: "video:38",
			startFrameIndex: 90_000,
			durationFrameCount: 750,
			sourceStartFrameIndex: 25,
		});
		expect(snapshot.tracks[1].clips[0]).toMatchObject({
			mediaId: "source:2",
			startFrameIndex: 90_050,
		});
		expect(snapshot.tracks[2].clips[0]).toMatchObject({
			mediaId: null,
			sourceStartFrameIndex: null,
		});
		expect(snapshot.mediaItems.map((m) => [m.id, m.type, m.filePath])).toEqual([
			["source:2", "audio", "/Mix/Reel 1/Audio Files/Dialog.wav"],
			["video:38", "video", "/Picture/Reel 1.mov"],
		]);
	});
});
