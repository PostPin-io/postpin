import { describe, expect, it } from "vitest";
import {
	buildSnapshot,
	categoriesToAdd,
	categoryFor,
	hexToRgba,
	frameRateOf,
	markIdOf,
	noteOf,
	paletteOf,
	parseAnnouncement,
	parseMarkerData,
	parseScenePath,
	pickAudioCodec,
	pickMovieType,
	pickRenderColourSpace,
	pickTemplate,
	pickVideoCodec,
	pruneMarkerData,
	rgbaToHex,
	selectionRange,
	splitNote,
	timingOf,
	toNleMarker,
	type CategoryInfo,
	type FlapiTimecode,
	type SceneInfo,
} from "../../src/adapters/baselight/convert.ts";

const tc = (h: number, m: number, s: number, f: number, fps: number): FlapiTimecode => ({
	h,
	m,
	s,
	f,
	fps,
});

const categories: CategoryInfo[] = [
	{ Key: "Red", Name: "Red", Colour: [1, 0, 0, 1] },
	{ Key: "DefaultMarkCat", Name: "Default Mark Category", Colour: [0.2, 0.4, 0.6, 1] },
];

describe("parseAnnouncement", () => {
	it("reads port and pid", () => {
		expect(parseAnnouncement('{"version":1,"port":53001,"pid":812}')).toEqual({
			port: 53001,
			pid: 812,
		});
	});

	it("takes a missing pid as unknown", () => {
		expect(parseAnnouncement('{"port":"53001"}')).toEqual({ port: 53001, pid: null });
	});

	it.each(["", "{", '{"port":0}', '{"port":70000}', '{"pid":3}'])("rejects %j", (text) => {
		expect(parseAnnouncement(text)).toBeNull();
	});
});

describe("frameRateOf", () => {
	it.each([
		[25, false, 25, 1, false],
		[24, false, 24, 1, false],
		[23.976, false, 24000, 1001, false],
		[29.97, true, 30000, 1001, true],
		[59.94, false, 60000, 1001, false],
	])("%s fps (drop %s) is %i/%i", (fps, drop, num, den, dropFrame) => {
		expect(frameRateOf(fps, drop)).toEqual({ fpsNumerator: num, fpsDenominator: den, dropFrame });
	});

	it("never counts whole rates as drop frame", () => {
		expect(frameRateOf(30, true).dropFrame).toBe(false);
	});

	it("rejects rates it can't read", () => {
		expect(() => frameRateOf(0, false)).toThrow();
	});
});

describe("timingOf", () => {
	it("counts absolute frames from the record timecode of the first frame", () => {
		const timing = timingOf(25, 0, tc(1, 0, 0, 0, 25));
		expect(timing.startFrame).toBe(90_000);
		expect(timing.offset).toBe(90_000);
	});

	it("subtracts a first frame that isn't 0", () => {
		const timing = timingOf(24, 100, tc(1, 0, 0, 0, 24));
		expect(timing.startFrame).toBe(86_400);
		expect(timing.offset).toBe(86_300);
	});

	it("reads drop-frame timecodes", () => {
		const timing = timingOf(29.97, 0, tc(0, 1, 0, 2, -30));
		expect(timing.frameRate.dropFrame).toBe(true);
		// 00:01:00;02 is the 1800th frame in drop frame
		expect(timing.startFrame).toBe(1800);
	});

	it("starts at 0 without a timecode", () => {
		expect(timingOf(25, 0, null)).toMatchObject({ startFrame: 0, offset: 0 });
	});
});

describe("colours", () => {
	it("takes FLAPI's 0..1 colours", () => {
		expect(rgbaToHex([1, 0.5, 0, 1])).toBe("#ff8000");
	});

	it("takes 0..255 colours too", () => {
		expect(rgbaToHex([255, 128, 0, 255])).toBe("#ff8000");
	});

	it("gives null for what isn't a colour", () => {
		expect(rgbaToHex(null)).toBeNull();
		expect(rgbaToHex([1, 2])).toBeNull();
	});

	it("makes the categories the palette, with their names", () => {
		expect(paletteOf(categories)).toEqual([
			{ id: "Red", hex: "#ff0000" },
			{ id: "DefaultMarkCat", hex: "#336699", name: "Default Mark Category" },
		]);
	});

	it("falls back to the first category for unknown colours", () => {
		expect(categoryFor("DefaultMarkCat", categories)).toBe("DefaultMarkCat");
		expect(categoryFor("#00ff00", categories)).toBe("Red");
	});
	it("turns a hex colour into FLAPI's RGBA and back", () => {
		expect(hexToRgba("#FF8000")).toEqual([1, 0.502, 0, 1]);
		expect(rgbaToHex(hexToRgba("#336699"))).toBe("#336699");
		expect(hexToRgba("red")).toBeNull();
	});

	it("adds only categories the scene has under no key or name, once each", () => {
		const wanted = [
			{ name: "VFX", hex: "#00ff00" },
			{ name: "vfx", hex: "#00ff00" },
			{ name: "red", hex: "#ff0000" },
			{ name: "default mark category", hex: "#000000" },
			{ name: "Grade", hex: "#0000ff" },
		];
		const strips = [{ Key: "Grade", Name: "Grade" }];
		expect(categoriesToAdd(wanted, [...categories, ...strips])).toEqual([
			{ name: "VFX", hex: "#00ff00" },
		]);
	});
});

describe("notes", () => {
	it.each([
		["Title", "", "Title"],
		["Title", "Line one\nLine two", "Title\nLine one\nLine two"],
		["", "Only a description", "\nOnly a description"],
		["Two\nlines", "", "Two lines"],
	])("%j + %j is %j", (title, description, note) => {
		expect(noteOf(title, description)).toBe(note);
	});

	it("round-trips title and description, category tags included", () => {
		const description = "#Sound\n\nhum at the start";
		expect(splitNote(noteOf("Check", description))).toEqual({ title: "Check", description });
	});

	it("reads a mark without a note", () => {
		expect(splitNote(null)).toEqual({ title: "", description: "" });
	});
});

describe("markers", () => {
	const timing = timingOf(25, 0, tc(1, 0, 0, 0, 25));

	it("turns a mark into an NLE marker", () => {
		const marker = toNleMarker(
			{ id: 7, frame: 50, note: "Flash\nframe 2", category: "Red" },
			timing,
			{ "7": '{"__postpin":1,"id":"m1"}' },
		);
		expect(marker).toEqual({
			nleId: "7",
			title: "Flash",
			description: "frame 2",
			frame: 90_050,
			duration: 0,
			color: "Red",
			customData: '{"__postpin":1,"id":"m1"}',
		});
	});

	it("reads mark ids from nleIds", () => {
		expect(markIdOf("12")).toBe(12);
		expect(markIdOf(null)).toBeNull();
		expect(markIdOf("{GUID}")).toBeNull();
	});

	it("reads marker data as an object or a JSON string", () => {
		expect(parseMarkerData({ "1": "a", "2": 3 })).toEqual({ "1": "a" });
		expect(parseMarkerData('{"1":"a"}')).toEqual({ "1": "a" });
		expect(parseMarkerData("nope")).toEqual({});
		expect(parseMarkerData(null)).toEqual({});
	});

	it("drops the data of deleted marks", () => {
		expect(pruneMarkerData({ "1": "a", "2": "b" }, [2, 3])).toEqual({ "2": "b" });
	});
});

describe("parseScenePath", () => {
	it("splits host, job and scene", () => {
		expect(parseScenePath("localhost:Feature:reel1/conform_v3")).toEqual({
			host: "localhost",
			job: "Feature",
			scene: "reel1/conform_v3",
		});
	});

	it("rejects paths without job or scene", () => {
		expect(() => parseScenePath("localhost:Feature")).toThrow();
	});
});

describe("buildSnapshot", () => {
	const scene: SceneInfo = {
		id: "scene-1",
		name: "conform_v3",
		timing: timingOf(25, 0, tc(1, 0, 0, 0, 25)),
		endFrame: 150,
		categories,
	};

	it("makes one track of shots with their media", () => {
		const snapshot = buildSnapshot(scene, [
			{
				id: 11,
				startFrame: 0,
				endFrame: 100,
				fps: 25,
				srcStartTimecode: tc(10, 0, 0, 0, 25),
				filePath: "/vol/media/A001.mov",
				name: "A001",
				category: "Red",
			},
			{
				id: 12,
				startFrame: 100,
				endFrame: 150,
				fps: null,
				srcStartTimecode: null,
				filePath: null,
				name: "",
				category: null,
			},
		]);
		expect(snapshot.startFrameIndex).toBe(90_000);
		expect(snapshot.durationFrameCount).toBe(150);
		expect(snapshot.tracks).toHaveLength(1);
		const [shot, blank] = snapshot.tracks[0]!.clips;
		expect(shot).toMatchObject({
			id: "11",
			mediaId: "/vol/media/A001.mov",
			startFrameIndex: 90_000,
			durationFrameCount: 100,
			sourceStartFrameIndex: 900_000,
			color: { name: "Red", hex: "#ff0000" },
		});
		expect(blank).toMatchObject({ mediaId: null, sourceStartFrameIndex: null, color: null });
		expect(snapshot.mediaItems).toEqual([
			expect.objectContaining({
				id: "/vol/media/A001.mov",
				name: "A001.mov",
				startTimecode: "10:00:00:00",
			}),
		]);
	});
});

describe("render picks", () => {
	it("prefers MP4 over QuickTime", () => {
		const types = [
			{ Key: "QT", Text: "QuickTime", Extensions: [".mov"] },
			{ Key: "MP4", Text: "MPEG-4", Extensions: ["mp4"] },
		];
		expect(pickMovieType(types)?.Key).toBe("MP4");
		expect(pickMovieType(types.slice(0, 1))?.Key).toBe("QT");
		expect(pickMovieType([])).toBeNull();
	});

	it("finds H.264 and AAC", () => {
		expect(
			pickVideoCodec([
				{ Key: "prores", Text: "ProRes" },
				{ Key: "avc1", Text: "H.264" },
			])?.Key,
		).toBe("avc1");
		expect(
			pickAudioCodec([
				{ Key: "pcm", Text: "PCM" },
				{ Key: "aac", Text: "AAC" },
			])?.Key,
		).toBe("aac");
		expect(pickAudioCodec([{ Key: "pcm", Text: "PCM" }])).toBeNull();
	});
});

describe("pickRenderColourSpace", () => {
	const spaces = ["FilmLight_TLog_EGamut2", "P3", "Video_Full", "WebVideo_Rec709_2025", "sRGB"];

	it("renders the stack output and other spaces for the web", () => {
		for (const template of ["None", "Input", "P3", "DolbyPQ", null, undefined]) {
			expect(pickRenderColourSpace(template, spaces)).toEqual({
				space: "WebVideo_Rec709_2025",
				tag: 1,
			});
		}
	});

	it("keeps a Rec.709 display space of the deliverable", () => {
		expect(pickRenderColourSpace("sRGB", spaces)).toEqual({ space: "sRGB", tag: 1 });
		expect(pickRenderColourSpace("Video_Full", spaces)).toEqual({ space: "Video_Full", tag: 0 });
	});

	it("falls back to Rec.1886 with the legacy tag, or to nothing", () => {
		expect(pickRenderColourSpace("None", ["P3", "Video_Full"])).toEqual({
			space: "Video_Full",
			tag: 0,
		});
		expect(pickRenderColourSpace("None", ["P3"])).toBeNull();
	});
});

describe("selectionRange", () => {
	const shots = [
		{ ShotId: 1, StartFrame: 0, EndFrame: 50 },
		{ ShotId: 2, StartFrame: 50, EndFrame: 120 },
		{ ShotId: 3, StartFrame: 120, EndFrame: 200 },
	];

	it("spans the selected shots", () => {
		expect(selectionRange(shots, [2])).toEqual({ start: 50, end: 120 });
		expect(selectionRange(shots, [3, 1])).toEqual({ start: 0, end: 200 });
	});

	it("is null without a selection", () => {
		expect(selectionRange(shots, [])).toBeNull();
		expect(selectionRange(shots, [9])).toBeNull();
	});
});

describe("pickTemplate", () => {
	const scene = { Name: "Untitled", RenderColourSpace: "None" };
	const dcp = { Name: "DCP", Disabled: 1, RenderColourSpace: "P3" };

	it("takes the deliverable named PostPin, enabled or not", () => {
		const own = { Name: " postpin ", Disabled: 1, RenderColourSpace: "P3" };
		expect(pickTemplate([scene, own])).toEqual({ template: own, own: true });
	});

	it("else the first enabled one", () => {
		expect(pickTemplate([dcp, scene])).toEqual({ template: scene, own: false });
		expect(pickTemplate([dcp])).toBeNull();
		expect(pickTemplate([])).toBeNull();
	});
});
