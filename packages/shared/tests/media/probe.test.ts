import { describe, expect, it, vi } from "vitest";
import { ffprobeArgs, parseProbe, PROGRESS_ARGS, progressReader } from "../../src/media/probe.ts";

const probeJson = (streams: object[], format: object = { duration: "10.5" }) =>
	JSON.stringify({ streams, format });

describe("parseProbe", () => {
	it("reads size, rotation, audio and duration", () => {
		const json = probeJson([
			{
				codec_type: "video",
				width: 1080,
				height: 1920,
				side_data_list: [{ side_data_type: "Display Matrix", rotation: -90 }],
			},
			{ codec_type: "audio" },
		]);
		expect(parseProbe(json)).toEqual({
			width: 1080,
			height: 1920,
			rotation: -90,
			hasAudio: true,
			duration: 10.5,
			timing: { fps: null, timecode: null, frameCount: null, durationSeconds: 10.5 },
		});
	});

	it("no rotation, no audio, and a duration ffprobe doesn't know", () => {
		const json = probeJson([{ codec_type: "video", width: 1920, height: 1080 }], {
			duration: "N/A",
		});
		expect(parseProbe(json)).toEqual({
			width: 1920,
			height: 1080,
			rotation: null,
			hasAudio: false,
			duration: null,
			timing: { fps: null, timecode: null, frameCount: null, durationSeconds: null },
		});
	});

	it("reads the timing: frame rate, frame count and the start timecode of a tmcd stream", () => {
		const json = probeJson([
			{
				codec_type: "video",
				width: 1920,
				height: 1080,
				avg_frame_rate: "30000/1001",
				nb_frames: "300",
				duration: "10.010000",
			},
			{ codec_type: "data", tags: { timecode: "01:00:00;00" } },
		]);
		expect(parseProbe(json).timing).toEqual({
			fps: 30000 / 1001,
			timecode: "01:00:00;00",
			frameCount: 300,
			durationSeconds: 10.01,
		});
	});

	it("falls back to r_frame_rate when avg_frame_rate is 0/0", () => {
		const json = probeJson([
			{
				codec_type: "video",
				width: 1920,
				height: 1080,
				avg_frame_rate: "0/0",
				r_frame_rate: "25/1",
			},
		]);
		expect(parseProbe(json).timing.fps).toBe(25);
	});

	it("throws without a video stream", () => {
		expect(() => parseProbe(probeJson([{ codec_type: "audio" }]))).toThrow("no video stream");
	});

	it("asks ffprobe for streams and format as JSON", () => {
		expect(ffprobeArgs("in.mov")).toEqual([
			"-v",
			"error",
			"-show_streams",
			"-show_format",
			"-of",
			"json",
			"in.mov",
		]);
	});
});

describe("progressReader", () => {
	it("turns out_time_us lines into fractions, also across chunks", () => {
		const onFraction = vi.fn();
		const read = progressReader(10, onFraction);
		read("frame=1\nout_time_us=2500");
		read("000\nprogress=continue\nout_time_us=10000000\n");
		read("out_time_us=12000000\n");
		expect(onFraction.mock.calls.map(([f]) => f)).toEqual([0.25, 1, 1]);
	});

	it("reports 1 once ffmpeg is done, although the last out_time falls short of the duration", () => {
		const onFraction = vi.fn();
		progressReader(10, onFraction)("out_time_us=9750000\nprogress=end\n");
		expect(onFraction.mock.calls.map(([f]) => f)).toEqual([0.975, 1]);
	});

	it("reports nothing without a duration", () => {
		const onFraction = vi.fn();
		progressReader(null, onFraction)("out_time_us=1000000\n");
		expect(onFraction).not.toHaveBeenCalled();
	});

	it("ffmpeg writes progress to stdout and keeps stderr for errors", () => {
		expect(PROGRESS_ARGS).toEqual(["-progress", "pipe:1", "-nostats", "-v", "error"]);
	});
});
