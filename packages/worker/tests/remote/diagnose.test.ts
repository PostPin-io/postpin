import { describe, expect, it } from "vitest";
import { proxyProblems } from "../../src/remote/diagnose.ts";

const r1080 = { width: 1920, height: 1080, bitRate: 8_000_000 };
const good = {
	codec_name: "h264",
	profile: "High",
	level: 42,
	pix_fmt: "yuv420p",
	width: 1920,
	height: 1080,
	has_b_frames: 0,
};

describe("proxyProblems", () => {
	it("passes a proxy as the server wants it", () => {
		expect(proxyProblems(good, [0, 2, 4, 6, 8], r1080, 10)).toEqual([]);
	});

	it("names what the server would reject or the player trip over", () => {
		expect(
			proxyProblems(
				{ ...good, profile: "Main", level: 40, pix_fmt: "nv12", has_b_frames: 2 },
				[0, 2, 3.2, 4, 6, 8],
				r1080,
				10,
			),
		).toEqual([
			"profile Main",
			"level 40, expected 42",
			"pixel format nv12",
			"has B-frames",
			"keyframes at 0.00, 2.00, 3.20, 4.00, 6.00, 8.00 s",
		]);
		expect(proxyProblems(undefined, [], r1080, 10)).toEqual(["no video stream"]);
	});
});
