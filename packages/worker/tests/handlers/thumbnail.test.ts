import { Readable } from "node:stream";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeFfmpegRun, fakeJob } from "../helpers.ts";
import { ffmpegLib, prisma, resetMocks, uploads } from "./mocks.ts";

vi.mock("../../src/lib/database.ts", async () => (await import("./mocks.ts")).database);
vi.mock("../../src/lib/storage.ts", async () => (await import("./mocks.ts")).storage);
vi.mock("../../src/lib/env.ts", async () => (await import("./mocks.ts")).env);
vi.mock("../../src/lib/ffmpeg.ts", async () => (await import("./mocks.ts")).ffmpegLib);
vi.mock("@aws-sdk/lib-storage", async () => (await import("./mocks.ts")).libStorage);
vi.mock("@postpin-io/shared/storage", async () => (await import("./mocks.ts")).sharedStorage);

import { thumbnail } from "../../src/handlers/thumbnail.ts";
import { BLURHASH_WIDTH, blurhashOf } from "../../src/lib/blurhash.ts";

type Size = { width: number } | { height: number } | { width: number; height: number };
const run = (size: Size, frame = 42) =>
	thumbnail(fakeJob("thumbnail", { mediaId: "m1", frame, size }) as never);
const graphArg = () => {
	const args: string[] = ffmpegLib.ffmpeg.mock.calls[0]![0];
	return args[args.indexOf("-filter_complex") + 1];
};
/** A plain grey RGBA frame, BLURHASH_WIDTH wide */
const greyFrame = (height: number) => Buffer.alloc(BLURHASH_WIDTH * height * 4, 128);

beforeEach(() => {
	resetMocks();
	vi.spyOn(console, "log").mockImplementation(() => {});
	ffmpegLib.ffmpeg.mockImplementation(() => ({
		...fakeFfmpegRun([Buffer.from("png")]),
		outputs: [Readable.from([greyFrame(18)])],
	}));
});

describe("thumbnail", () => {
	it("selects the frame from the original and uploads it as PNG", async () => {
		await run({ width: 320 });
		const args: string[] = ffmpegLib.ffmpeg.mock.calls[0]![0];
		expect(args[args.indexOf("-i") + 1]).toBe("https://s3/m1/original");
		expect(args).toContain("pipe:1");
		expect(ffmpegLib.ffmpeg.mock.calls[0]![2]).toBe(1);
		expect(uploads).toHaveLength(1);
		expect(uploads[0]!.params).toMatchObject({
			Bucket: "bucket",
			Key: "m1/thumbnail",
			ContentType: "image/png",
		});
		expect(uploads[0]!.body).toEqual(Buffer.from("png"));
	});

	it.each([
		[{ width: 320 }, "scale=320:-2"],
		[{ height: 180 }, "scale=-2:180"],
		[{ width: 320, height: 180 }, "scale=320:180"],
	])("scales to %j", async (size, expected) => {
		await run(size);
		expect(graphArg()).toContain("select=eq(n\\,42),split=2");
		expect(graphArg()).toContain(`[a]${expected}[full]`);
	});

	it("writes a tiny raw RGBA copy for the blurhash to fd 3", async () => {
		await run({ width: 320 });
		const args: string[] = ffmpegLib.ffmpeg.mock.calls[0]![0];
		expect(graphArg()).toContain(`[b]scale=${BLURHASH_WIDTH}:-1:flags=area,format=rgba[tiny]`);
		expect(args.slice(args.lastIndexOf("-map"))).toEqual([
			"-map",
			"[tiny]",
			"-frames:v",
			"1",
			"-f",
			"rawvideo",
			"pipe:3",
		]);
	});

	it("upserts the thumbnail record after the upload", async () => {
		await run({ width: 320 }, 7);
		const record = {
			contentType: "image/png",
			frame: 7,
			blurhash: blurhashOf(greyFrame(18)),
			status: "COMPLETED",
		};
		expect(prisma.thumbnail.upsert).toHaveBeenCalledWith({
			where: { mediaId: "m1" },
			update: record,
			create: { mediaId: "m1", ...record },
		});
	});

	it("records no blurhash when the raw frame is empty", async () => {
		ffmpegLib.ffmpeg.mockImplementation(() => fakeFfmpegRun([Buffer.from("png")]));
		ffmpegLib.ffmpeg.mockImplementationOnce(() => ({
			...fakeFfmpegRun([Buffer.from("png")]),
			outputs: [Readable.from([Buffer.alloc(0)])],
		}));
		await run({ width: 320 });
		expect(prisma.thumbnail.upsert).toHaveBeenCalledWith(
			expect.objectContaining({ update: expect.objectContaining({ blurhash: null }) }),
		);
	});

	it("does not record a thumbnail when ffmpeg fails", async () => {
		ffmpegLib.ffmpeg.mockImplementation(() =>
			fakeFfmpegRun([], new Error("ffmpeg exited with code 1"), 1),
		);
		await expect(run({ width: 320 })).rejects.toThrow("ffmpeg exited");
		expect(prisma.thumbnail.upsert).not.toHaveBeenCalled();
	});
});

describe("thumbnail while the original uploads after its proxies", () => {
	it("reads the largest finished proxy", async () => {
		prisma.media.findUnique.mockResolvedValue({ originalPending: true });
		prisma.mediaFile.findFirst.mockResolvedValue({ id: "p1080" });
		await run({ width: 320 });
		expect(prisma.mediaFile.findFirst).toHaveBeenCalledWith(
			expect.objectContaining({
				where: { proxyOfId: "m1", status: "COMPLETED" },
				orderBy: { height: "desc" },
			}),
		);
		const args: string[] = ffmpegLib.ffmpeg.mock.calls[0]![0];
		expect(args[args.indexOf("-i") + 1]).toBe("https://s3/m1/proxy-p1080");
	});

	it("fails without a finished proxy", async () => {
		prisma.media.findUnique.mockResolvedValue({ originalPending: true });
		prisma.mediaFile.findFirst.mockResolvedValue(null);
		await expect(run({ width: 320 })).rejects.toThrow("no proxy to read");
	});
});
