import { describe, expect, it } from "vitest";
import { compositeArgs } from "../../src/media/composite.ts";

const options = {
	width: 1920,
	height: 1080,
	fps: "30000/1001",
	duration: 10,
	clips: [
		{ path: "/a.mov", in: 5, at: 0, duration: 4 },
		{ path: "/b.mov", in: 0, at: 8, duration: 4 },
	],
	audio: "/mix.wav",
	output: "/out.mp4",
};
const after = (args: string[], flag: string, nth = 0) =>
	args.filter((_, i) => args[i - 1] === flag)[nth];

describe("compositeArgs", () => {
	it("reads each clip's part, cut to the output's length, and the audio last", () => {
		const args = compositeArgs(options);
		expect(args.filter((_, i) => args[i - 1] === "-i")).toEqual(["/a.mov", "/b.mov", "/mix.wav"]);
		expect(after(args, "-ss", 0)).toBe("5.000000");
		// b starts at 8 of 10 s: only 2 s of it
		expect(after(args, "-t", 1)).toBe("2.000000");
		expect(after(args, "-map", 1)).toBe("2:a:0");
		expect(args.at(-1)).toBe("/out.mp4");
	});

	it("lays the clips on black in order, each at its time", () => {
		const graph = after(compositeArgs(options), "-filter_complex");
		expect(graph).toMatch(/^color=c=black:s=1920x1080:r=30000\/1001:d=10\.000000\[v0\];/);
		expect(graph).toContain("[0:v:0]scale=1920:1080:");
		expect(graph).toContain("setpts=PTS-STARTPTS+8.000000/TB[c1]");
		expect(graph).toContain("[v1][c1]overlay=eof_action=pass:repeatlast=0[v2]");
		expect(graph).toMatch(/\[v2\]format=yuv420p\[out\]$/);
	});

	it("is only black without clips, and leaves out clips after the end", () => {
		const args = compositeArgs({
			...options,
			width: 721,
			clips: [{ path: "/late.mov", in: 0, at: 12, duration: 1 }],
		});
		expect(args.filter((_, i) => args[i - 1] === "-i")).toEqual(["/mix.wav"]);
		expect(after(args, "-filter_complex")).toBe(
			"color=c=black:s=722x1080:r=30000/1001:d=10.000000[v0];[v0]format=yuv420p[out]",
		);
		expect(after(args, "-map", 1)).toBe("0:a:0");
	});

	it("writes the start timecode when there is one", () => {
		expect(after(compositeArgs({ ...options, timecode: "01:00:00;00" }), "-timecode")).toBe(
			"01:00:00;00",
		);
		expect(compositeArgs(options)).not.toContain("-timecode");
	});
});
