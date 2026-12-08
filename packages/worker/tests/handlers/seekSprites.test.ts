import { Readable } from "node:stream";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeJob } from "../helpers.ts";
import { ffmpegLib, prisma, resetMocks, s3Client, sharedStorage } from "./mocks.ts";

vi.mock("../../src/lib/database.ts", async () => (await import("./mocks.ts")).database);
vi.mock("../../src/lib/storage.ts", async () => (await import("./mocks.ts")).storage);
vi.mock("../../src/lib/env.ts", async () => (await import("./mocks.ts")).env);
vi.mock("../../src/lib/ffmpeg.ts", async (importOriginal) => ({
	...(await import("./mocks.ts")).ffmpegLib,
	probedRotation: (await importOriginal<typeof import("../../src/lib/ffmpeg.ts")>()).probedRotation,
}));
vi.mock("@postpin-io/shared/storage", async () => (await import("./mocks.ts")).sharedStorage);
const imageSizes = vi.hoisted(() => ({ storeImageSizes: vi.fn(async (_mediaId: string) => {}) }));
vi.mock("../../src/lib/image-sizes.ts", () => imageSizes);

import { seekSprites } from "../../src/handlers/seekSprites.ts";

const jpeg = (n: number) => Buffer.from([0xff, 0xd8, 0xff, 0xe0, n, 0xff, 0xd9]);
const segments = (count: number) =>
	Array.from({ length: count }, (_, i) => ({ duration: 2.002, offset: i * 10, length: 10 }));
const proxy = (count: number, width = 854, height = 480) => ({
	id: "proxy-1",
	width,
	height,
	hls: { init: { offset: 0, length: 10 }, segments: segments(count) },
});
const probeOf = (width: number, height: number, rotation?: number) => ({
	streams: [
		{
			codec_type: "video",
			width,
			height,
			...(rotation !== undefined && { side_data_list: [{ rotation }] }),
		},
	],
	format: {},
});
// in the processing flow: movieBarcode is its parent
/** ffmpeg writing the full sheets to stdout and the small ones to pipe 3 */
const fakeRun = (full: Buffer[], small: Buffer[], error?: Error) => ({
	stdout: Readable.from(full),
	outputs: [Readable.from(small)],
	done: error ? Promise.reject(error) : Promise.resolve(),
});
/** the -filter_complex graph the job ran */
const filterGraph = () => {
	const args: string[] = ffmpegLib.ffmpeg.mock.calls[0]![0];
	return args[args.indexOf("-filter_complex") + 1];
};
const job = () => ({
	...fakeJob("seekSprites", { mediaId: "m1" }, { "bull:transcode:1": { proxyId: "proxy-1" } }),
	parent: { id: "barcode-1", queueKey: "bull:light" },
});

beforeEach(() => {
	resetMocks();
	imageSizes.storeImageSizes.mockClear();
	prisma.mediaFile.findUniqueOrThrow.mockResolvedValue(proxy(150));
	// the probe hasn't stored the size yet: the job asks the original
	ffmpegLib.ffprobe.mockResolvedValue(probeOf(1920, 1080));
	// 150 keyframes: two full sheets of 100, one small sheet of 400
	ffmpegLib.ffmpeg.mockImplementation(() =>
		fakeRun([Buffer.concat([jpeg(0), jpeg(1)])], [jpeg(9)]),
	);
});

describe("seekSprites", () => {
	it("without a transcode child, reads the smallest finished proxy the plugin uploaded", async () => {
		prisma.mediaFile.findFirstOrThrow.mockResolvedValue(proxy(150));
		await seekSprites(fakeJob("seekSprites", { mediaId: "m1" }) as never);
		expect(prisma.mediaFile.findFirstOrThrow).toHaveBeenCalledWith({
			where: { proxyOfId: "m1", status: "COMPLETED" },
			orderBy: { height: "asc" },
		});
		expect(prisma.mediaFile.findUniqueOrThrow).not.toHaveBeenCalled();
		expect(ffmpegLib.ffmpeg).toHaveBeenCalled();
	});

	it("fails without a child and without a finished proxy", async () => {
		prisma.mediaFile.findFirstOrThrow.mockRejectedValue(new Error("No MediaFile found"));
		await expect(seekSprites(fakeJob("seekSprites", { mediaId: "m1" }) as never)).rejects.toThrow(
			"No MediaFile found",
		);
		expect(ffmpegLib.ffmpeg).not.toHaveBeenCalled();
	});

	it("tiles the proxy's keyframes into 10x10 sheets from a presigned proxy URL", async () => {
		await seekSprites(job() as never);
		expect(prisma.mediaFile.findUniqueOrThrow).toHaveBeenCalledWith({ where: { id: "proxy-1" } });
		expect(sharedStorage.getPresignedUrl).toHaveBeenCalledWith(s3Client, expect.anything(), {
			mediaId: "m1",
			type: "proxy",
			proxyId: "proxy-1",
		});
		const args: string[] = ffmpegLib.ffmpeg.mock.calls[0]![0];
		expect(args.slice(0, 5)).toEqual([
			"-nostdin",
			"-skip_frame",
			"nokey",
			"-i",
			"https://s3/m1/proxy-proxy-1",
		]);
		// 854x480 -> 320x179.9, rounded to an even 180; the small tiles a quarter of that
		expect(filterGraph()).toBe(
			"[0:v]scale=320:180:force_original_aspect_ratio=decrease,pad=320:180:(ow-iw)/2:(oh-ih)/2,split[full][small];" +
				"[full]tile=10x10[sheets];[small]scale=80:45,tile=20x20[smallSheets]",
		);
		// the full sheets on stdout, the small ones on the extra pipe
		const pipeOf = (label: string) =>
			args.slice(args.indexOf(label)).find((a) => a.startsWith("pipe:"));
		expect(pipeOf("[sheets]")).toBe("pipe:1");
		expect(pipeOf("[smallSheets]")).toBe("pipe:3");
		expect(ffmpegLib.ffmpeg.mock.calls[0]![2]).toBe(1);
	});

	it("uploads one JPEG per sheet and stores the sprite layout", async () => {
		await expect(seekSprites(job() as never)).resolves.toEqual({ proxyId: "proxy-1" });
		expect(
			s3Client.putObject.mock.calls
				.map(([p]) => [p.Key, p.Body])
				.sort(([a], [b]) => (a < b ? -1 : 1)),
		).toEqual([
			["m1/sprite-0", jpeg(0)],
			["m1/sprite-0_small", jpeg(9)],
			["m1/sprite-1", jpeg(1)],
		]);
		expect(s3Client.putObject.mock.calls[0]![0]).toMatchObject({
			Bucket: "bucket",
			ContentType: "image/jpeg",
		});
		expect(prisma.media.update).toHaveBeenCalledWith({
			where: { id: "m1" },
			data: {
				seekSprites: {
					interval: 2.002,
					tileWidth: 320,
					tileHeight: 180,
					columns: 10,
					rows: 10,
					count: 150,
					sheets: 2,
					small: { tileWidth: 80, tileHeight: 45, columns: 20, rows: 20, sheets: 1 },
				},
			},
		});
	});

	it("rounds the tile height to an even number for other aspect ratios", async () => {
		prisma.mediaFile.findUniqueOrThrow.mockResolvedValue(proxy(150, 640, 480));
		await seekSprites(job() as never);
		expect(prisma.media.update.mock.calls[0]![0].data.seekSprites.tileHeight).toBe(240);
	});

	it.each([
		["portrait proxies", proxy(150, 480, 854), { width: 1080, height: 1920, rotation: 0 }],
		// plugins from before portrait boxes: landscape box, the original tells it's vertical
		["vertical video in a landscape box", proxy(150), { width: 1080, height: 1920, rotation: 0 }],
		[
			"a phone video turned by its display matrix",
			proxy(150),
			{ width: 1920, height: 1080, rotation: -90 },
		],
	])("turns the tiles for %s", async (_name, row, original) => {
		prisma.mediaFile.findUniqueOrThrow.mockResolvedValue(row);
		prisma.mediaFile.findFirst.mockResolvedValue(original);
		await seekSprites(job() as never);
		expect(filterGraph()).toContain(
			"scale=180:320:force_original_aspect_ratio=decrease,pad=180:320:(ow-iw)/2:(oh-ih)/2,",
		);
		expect(filterGraph()).toContain("[small]scale=45:80,");
		expect(prisma.media.update.mock.calls[0]![0].data.seekSprites).toMatchObject({
			tileWidth: 180,
			tileHeight: 320,
		});
	});

	it("asks the original when the probe hasn't stored its size yet", async () => {
		// an old plugin's landscape boxes, the probe still running: only the original tells
		prisma.mediaFile.findFirst.mockResolvedValue({ width: null, height: null, rotation: null });
		ffmpegLib.ffprobe.mockResolvedValue(probeOf(1920, 1080, -90));
		await seekSprites(job() as never);
		expect(ffmpegLib.ffprobe).toHaveBeenCalledWith("https://s3/m1/original");
		expect(prisma.media.update.mock.calls[0]![0].data.seekSprites).toMatchObject({
			tileWidth: 180,
			tileHeight: 320,
		});
	});

	it("keeps the proxy's box when even the original can't tell", async () => {
		ffmpegLib.ffprobe.mockRejectedValue(new Error("no"));
		vi.spyOn(console, "error").mockImplementation(() => {});
		await seekSprites(job() as never);
		expect(prisma.media.update.mock.calls[0]![0].data.seekSprites).toMatchObject({
			tileWidth: 320,
			tileHeight: 180,
		});
	});

	it("measures the images when rendered again on its own, not in the processing flow", async () => {
		await seekSprites(job() as never);
		expect(imageSizes.storeImageSizes).not.toHaveBeenCalled();
		prisma.mediaFile.findFirstOrThrow.mockResolvedValue(proxy(150));
		await seekSprites(fakeJob("seekSprites", { mediaId: "m1" }) as never);
		expect(imageSizes.storeImageSizes).toHaveBeenCalledWith("m1");
	});

	it("fails when ffmpeg wrote a different number of sheets than the keyframes need", async () => {
		prisma.mediaFile.findUniqueOrThrow.mockResolvedValue(proxy(201));
		await expect(seekSprites(job() as never)).rejects.toThrow(
			"Expected sheets for 201 keyframes, ffmpeg wrote 2",
		);
		expect(prisma.media.update).not.toHaveBeenCalled();
	});

	it("fails when ffmpeg wrote a different number of small sheets", async () => {
		ffmpegLib.ffmpeg.mockImplementation(() =>
			fakeRun([Buffer.concat([jpeg(0), jpeg(1)])], [jpeg(8), jpeg(9)]),
		);
		await expect(seekSprites(job() as never)).rejects.toThrow(
			"Expected small sheets for 150 keyframes, ffmpeg wrote 2",
		);
		expect(prisma.media.update).not.toHaveBeenCalled();
	});

	it("fails with ffmpeg's error after uploading what it wrote", async () => {
		ffmpegLib.ffmpeg.mockImplementation(() =>
			fakeRun([jpeg(0)], [], new Error("ffmpeg exited with code 1")),
		);
		await expect(seekSprites(job() as never)).rejects.toThrow("ffmpeg exited with code 1");
		expect(s3Client.putObject).toHaveBeenCalledOnce();
		expect(prisma.media.update).not.toHaveBeenCalled();
	});

	it("rejects a proxy without a valid HLS index", async () => {
		prisma.mediaFile.findUniqueOrThrow.mockResolvedValue({ ...proxy(1), hls: null });
		await expect(seekSprites(job() as never)).rejects.toThrow();
		expect(ffmpegLib.ffmpeg).not.toHaveBeenCalled();
	});
});
