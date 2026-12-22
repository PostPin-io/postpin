import { describe, expect, it, vi } from "vitest";
import { createReviewEncoder } from "../src/reviewEncoder.ts";

describe("review encoder", () => {
	it("shares the hardware test between Info and simultaneous encodes", async () => {
		const test = vi.fn(async (_args: string[]) => {});
		const encoder = createReviewEncoder("darwin", test);
		expect(test).not.toHaveBeenCalled();
		const [name, used] = await Promise.all([
			encoder.preferred(),
			encoder.encode(async (choice) => choice.encoder),
		]);
		expect(name).toBe("h264_videotoolbox");
		expect(used).toBe(name);
		expect(test).toHaveBeenCalledOnce();
		expect(test.mock.calls[0]![0].join(" ")).toContain("-allow_sw 0");
	});

	it("skips unusable drivers and stops at the first successful test", async () => {
		const test = vi.fn(async (args: string[]) => {
			if (args.includes("h264_nvenc")) throw new Error("no NVIDIA driver");
		});
		expect(await createReviewEncoder("win32", test).preferred()).toBe("h264_amf");
		expect(test).toHaveBeenCalledTimes(2);
	});

	it("passes the working VA-API device to the encode", async () => {
		const encoder = createReviewEncoder(
			"linux",
			async (args) => {
				if (!args.includes("vaapi=va:/dev/dri/renderD129")) throw new Error("no device");
			},
			() => ["/dev/dri/renderD128", "/dev/dri/renderD129"],
		);
		expect(await encoder.encode(async (choice) => choice)).toEqual({
			encoder: "h264_vaapi",
			vaapiDevice: "/dev/dri/renderD129",
		});
	});

	it("tries software only once when no hardware works", async () => {
		const encoder = createReviewEncoder("win32", async () => {
			throw new Error("no GPU");
		});
		const run = vi.fn().mockRejectedValue(new Error("broken file"));
		expect(await encoder.preferred()).toBe("libx264");
		await expect(encoder.encode(run)).rejects.toThrow("broken file");
		expect(run).toHaveBeenCalledOnce();
	});

	it("remembers a successful CPU retry when the real job exhausts GPU resources", async () => {
		const encoder = createReviewEncoder("darwin", async () => {});
		const run = vi.fn().mockRejectedValueOnce(new Error("GPU busy")).mockResolvedValue("done");
		expect(await encoder.encode(run)).toBe("done");
		expect(run.mock.calls.map(([choice]) => choice.encoder)).toEqual([
			"h264_videotoolbox",
			"libx264",
		]);
		expect(await encoder.preferred()).toBe("libx264");
	});

	it("lets the server take over when both attempts fail without disabling hardware", async () => {
		const encoder = createReviewEncoder("darwin", async () => {});
		const run = vi.fn().mockRejectedValue(new Error("broken input"));
		await expect(encoder.encode(run)).rejects.toThrow("broken input");
		expect(run).toHaveBeenCalledTimes(2);
		expect(await encoder.preferred()).toBe("h264_videotoolbox");
	});
});
