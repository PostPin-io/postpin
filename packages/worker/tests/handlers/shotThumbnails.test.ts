import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Readable } from "node:stream";
import { fakeFfmpegRun, fakeJob } from "../helpers.ts";
import { BLURHASH_WIDTH, blurhashOf } from "../../src/lib/blurhash.ts";
import {
	ffmpegLib,
	prisma,
	resetMocks,
	s3Client,
	sharedStorage,
	uploadDone,
	uploads,
} from "./mocks.ts";

vi.mock("../../src/lib/database.ts", async () => (await import("./mocks.ts")).database);
vi.mock("../../src/lib/storage.ts", async () => (await import("./mocks.ts")).storage);
vi.mock("../../src/lib/env.ts", async () => (await import("./mocks.ts")).env);
vi.mock("../../src/lib/ffmpeg.ts", async (importOriginal) => ({
	...(await import("./mocks.ts")).ffmpegLib,
	probedRotation: (await importOriginal<typeof import("../../src/lib/ffmpeg.ts")>()).probedRotation,
}));
vi.mock("@postpin-io/shared/storage", async () => (await import("./mocks.ts")).sharedStorage);
vi.mock("@aws-sdk/lib-storage", async () => (await import("./mocks.ts")).libStorage);
const storeImageSizes = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("../../src/lib/image-sizes.ts", () => ({ storeImageSizes }));

import { PROGRESS_INTERVAL_MS, shotThumbnails } from "../../src/handlers/shotThumbnails.ts";

/** A snapshot at 25 fps starting at 01:00:00:00 with one 50-frame clip per shot */
function snapshot(shotCount: number) {
	return {
		id: "t",
		name: "t",
		frameRate: { fpsNumerator: 25, fpsDenominator: 1, dropFrame: false },
		startFrameIndex: 90000,
		durationFrameCount: shotCount * 50,
		metadata: {},
		mediaItems: [],
		tracks: [
			{
				id: "v1",
				type: "video",
				name: "V1",
				clips: Array.from({ length: shotCount }, (_, i) => ({
					id: `c${i}`,
					name: `c${i}`,
					mediaId: null,
					startFrameIndex: 90000 + i * 50,
					durationFrameCount: 50,
					sourceStartFrameIndex: null,
					speed: 1,
					metadata: {},
					color: null,
				})),
			},
		],
	};
}

const job = (generation = "g2") => fakeJob("shotThumbnails", { mediaId: "m1", generation });
/** The export as the handler reads it, with the media's current generation */
const exportRow = (shotCount: number | null, generation = "g2") => ({
	timelineSnapshot: shotCount === null ? null : snapshot(shotCount),
	media: { shotThumbnailsGeneration: generation },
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

const filterOf = () => {
	const args: string[] = ffmpegLib.ffmpeg.mock.calls[0]![0];
	return args[args.indexOf("-filter_complex") + 1];
};

/** A grey 16:9 frame as ffmpeg writes it for the blurhash */
const tinyFrame = Buffer.alloc(BLURHASH_WIDTH * 18 * 4, 128);
const tinyHash = blurhashOf(tinyFrame);
/** The JPEGs on stdout and fd 3, the raw frame for the blurhash on fd 4 */
const shotRun = (error?: Error) => {
	const run = fakeFfmpegRun(error ? [] : [Buffer.from("jpg")], error, 1);
	return { ...run, outputs: [...run.outputs, Readable.from(error ? [] : [tinyFrame])] };
};

const seekArgs = () =>
	ffmpegLib.ffmpeg.mock.calls.map(([args]: [string[]]) => args[args.indexOf("-ss") + 1]);

beforeEach(() => {
	resetMocks();
	storeImageSizes.mockReset().mockResolvedValue(undefined);
	prisma.export.findUniqueOrThrow.mockResolvedValue(exportRow(3));
	prisma.media.updateMany.mockResolvedValue({ count: 1 });
	ffmpegLib.ffmpeg.mockImplementation(() => shotRun());
	// the probe hasn't stored the size yet: the job asks the original
	ffmpegLib.ffprobe.mockResolvedValue(probeOf(1920, 1080));
});

afterEach(() => {
	vi.restoreAllMocks();
});

/** A clock that moves on by more than the progress interval every time it is read */
const fastClock = () => {
	let now = 0;
	vi.spyOn(Date, "now").mockImplementation(() => (now += PROGRESS_INTERVAL_MS + 1));
};
const publishedReady = () =>
	prisma.media.updateMany.mock.calls.map(
		([arg]: [{ data: { shotThumbnails: { ready?: number } } }]) => arg.data.shotThumbnails.ready,
	);

describe("shotThumbnails: the images ready so far", () => {
	it("are published while it renders, counted from the first shot, and the end without `ready`", async () => {
		fastClock();
		prisma.export.findUniqueOrThrow.mockResolvedValue(exportRow(8));
		await shotThumbnails(job() as never);

		const readies = publishedReady();
		expect(readies.at(-1)).toBeUndefined();
		const progress = readies.slice(0, -1) as number[];
		expect(progress.length).toBeGreaterThan(0);
		for (const [i, ready] of progress.entries()) {
			expect(ready).toBeGreaterThan(i === 0 ? 0 : progress[i - 1]!);
			expect(ready).toBeLessThan(8);
		}
		for (const [arg] of prisma.media.updateMany.mock.calls) {
			expect(arg.where).toEqual({ id: "m1", shotThumbnailsGeneration: "g2" });
		}
	});

	it("only count the unbroken run from the first shot", async () => {
		fastClock();
		prisma.export.findUniqueOrThrow.mockResolvedValue(exportRow(10));
		// shot 0 takes longest: everything after it is done first, but can't be shown in order
		uploadDone.mockImplementation(async (key?: string) => {
			if (key?.endsWith("-0")) await new Promise((resolve) => setTimeout(resolve, 30));
		});
		await shotThumbnails(job() as never);
		expect(publishedReady()).toEqual([undefined]);
	});

	it("are not published more often than every PROGRESS_INTERVAL_MS", async () => {
		// the real clock: rendering the test's shots takes far less than a second
		prisma.export.findUniqueOrThrow.mockResolvedValue(exportRow(8));
		await shotThumbnails(job() as never);
		expect(publishedReady()).toEqual([undefined]);
	});

	it("stop being rendered once a newer render took over", async () => {
		fastClock();
		prisma.export.findUniqueOrThrow.mockResolvedValue(exportRow(40));
		prisma.media.updateMany.mockResolvedValue({ count: 0 });
		await shotThumbnails(job("g2") as never);

		expect(ffmpegLib.ffmpeg.mock.calls.length).toBeLessThan(40);
		const matches = sharedStorage.deleteShotThumbnails.mock.calls[0]![3] as unknown as (
			g: string | null,
		) => boolean;
		expect(["g1", "g2", "g3"].filter(matches)).toEqual(["g2"]);
		expect(storeImageSizes).not.toHaveBeenCalled();
	});
});

describe("shotThumbnails", () => {
	it("measures the images after publishing, once the old generation is deleted", async () => {
		const order: string[] = [];
		sharedStorage.deleteShotThumbnails.mockImplementation(async () => {
			order.push("delete old");
			return 3;
		});
		storeImageSizes.mockImplementation(async () => {
			order.push("measure");
		});
		await shotThumbnails(job() as never);
		expect(storeImageSizes).toHaveBeenCalledWith("m1");
		expect(order).toEqual(["delete old", "measure"]);
	});

	it("measures even when deleting the old generation failed", async () => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		sharedStorage.deleteShotThumbnails.mockRejectedValue(new Error("S3 down"));
		await shotThumbnails(job() as never);
		expect(storeImageSizes).toHaveBeenCalledWith("m1");
	});

	it("a failed measurement doesn't fail the job", async () => {
		const logged = vi.spyOn(console, "error").mockImplementation(() => {});
		storeImageSizes.mockRejectedValue(new Error("S3 down"));
		await expect(shotThumbnails(job() as never)).resolves.toBeUndefined();
		expect(logged).toHaveBeenCalledWith("Measuring the images of m1 failed", expect.any(Error));
	});

	it("a job from before generations renders for media without one, under the old keys", async () => {
		prisma.export.findUniqueOrThrow.mockResolvedValue({
			timelineSnapshot: snapshot(2),
			media: { shotThumbnailsGeneration: null },
		});
		await shotThumbnails(fakeJob("shotThumbnails", { mediaId: "m1" } as never) as never);
		expect(uploads.map((u) => u.params.Key).sort()).toEqual([
			"m1/shotThumbnails-0",
			"m1/shotThumbnails-0_large",
			"m1/shotThumbnails-1",
			"m1/shotThumbnails-1_large",
		]);
		expect(prisma.media.updateMany).toHaveBeenCalledWith({
			where: { id: "m1", shotThumbnailsGeneration: null },
			data: {
				shotThumbnails: {
					count: 2,
					width: 320,
					height: 180,
					large: { width: 1280, height: 720 },
					blurhashes: [tinyHash, tinyHash],
				},
			},
		});
		// its own images are the keys without a generation: nothing to clean up
		expect(sharedStorage.deleteShotThumbnails).not.toHaveBeenCalled();
		expect(storeImageSizes).toHaveBeenCalledWith("m1");
	});

	it("a job from before generations is skipped once the media has a generation", async () => {
		await shotThumbnails(fakeJob("shotThumbnails", { mediaId: "m1" } as never) as never);
		expect(ffmpegLib.ffmpeg).not.toHaveBeenCalled();
		expect(prisma.media.updateMany).not.toHaveBeenCalled();
	});

	it("doesn't measure when it was overtaken or never started", async () => {
		prisma.media.updateMany.mockResolvedValue({ count: 0 });
		await shotThumbnails(job("g2") as never);
		prisma.export.findUniqueOrThrow.mockResolvedValue(exportRow(3, "g3"));
		await shotThumbnails(job("g2") as never);
		expect(storeImageSizes).not.toHaveBeenCalled();
	});

	it("needs a timeline snapshot on the export", async () => {
		prisma.export.findUniqueOrThrow.mockResolvedValue(exportRow(null));
		await expect(shotThumbnails(job() as never)).rejects.toThrow(
			"shotThumbnails needs a timeline snapshot",
		);
		expect(prisma.export.findUniqueOrThrow).toHaveBeenCalledWith({
			where: { mediaId: "m1" },
			select: {
				timelineSnapshot: true,
				media: {
					select: {
						shotThumbnailsGeneration: true,
						original: { select: { width: true, height: true, rotation: true } },
					},
				},
			},
		});
	});

	it("asks the original when the probe hasn't stored its size yet", async () => {
		ffmpegLib.ffprobe.mockResolvedValue(probeOf(1920, 1080, 90));
		await shotThumbnails(job() as never);
		expect(ffmpegLib.ffprobe).toHaveBeenCalledWith("https://s3/m1/original");
		expect(filterOf()).toContain("scale=180:320:");
	});

	it("stays landscape when even the original can't tell", async () => {
		ffmpegLib.ffprobe.mockRejectedValue(new Error("no"));
		vi.spyOn(console, "error").mockImplementation(() => {});
		await shotThumbnails(job() as never);
		expect(filterOf()).toContain("scale=320:180:");
	});

	it.each([
		["vertical video", { width: 1080, height: 1920, rotation: 0 }],
		["a phone video turned by its display matrix", { width: 1920, height: 1080, rotation: 90 }],
	])("renders %s into portrait boxes", async (_name, original) => {
		const row = exportRow(3);
		prisma.export.findUniqueOrThrow.mockResolvedValue({
			...row,
			media: { ...row.media, original },
		});
		await shotThumbnails(job() as never);
		const args: string[] = ffmpegLib.ffmpeg.mock.calls[0]![0];
		expect(args[args.indexOf("-filter_complex") + 1]).toBe(
			"[0:v]split=3[a][b][c];" +
				"[a]scale=180:320:force_original_aspect_ratio=decrease,pad=180:320:(ow-iw)/2:(oh-ih)/2[small];" +
				"[b]scale=720:1280:force_original_aspect_ratio=decrease,pad=720:1280:(ow-iw)/2:(oh-ih)/2[large];" +
				// the blurhash copy turned too
				"[c]scale=32:57:force_original_aspect_ratio=decrease,pad=32:57:(ow-iw)/2:(oh-ih)/2,format=rgba[tiny]",
		);
		expect(prisma.media.updateMany.mock.calls.at(-1)![0].data.shotThumbnails).toMatchObject({
			width: 180,
			height: 320,
			large: { width: 720, height: 1280 },
		});
	});

	it("seeks to the middle frame of each shot, relative to the timeline start", async () => {
		await shotThumbnails(job() as never);
		// shot i's thumbnail frame is 25 frames in; secondsAtFrame adds half a frame
		expect(seekArgs()).toEqual(["1.02", "3.02", "5.02"]);
		const args: string[] = ffmpegLib.ffmpeg.mock.calls[0]![0];
		expect(args.indexOf("-ss")).toBeLessThan(args.indexOf("-i"));
		expect(args[args.indexOf("-i") + 1]).toBe("https://s3/m1/original");
	});

	it("uploads a small and a large JPEG per shot under its generation and index and publishes the count", async () => {
		await shotThumbnails(job() as never);
		expect(uploads.map((u) => u.params.Key).sort()).toEqual([
			"m1/shotThumbnails-g2-0",
			"m1/shotThumbnails-g2-0_large",
			"m1/shotThumbnails-g2-1",
			"m1/shotThumbnails-g2-1_large",
			"m1/shotThumbnails-g2-2",
			"m1/shotThumbnails-g2-2_large",
		]);
		expect(uploads[0]!.params).toMatchObject({ Bucket: "bucket", ContentType: "image/jpeg" });
		expect(uploads[0]!.body).toEqual(Buffer.from("jpg"));
		expect(prisma.media.updateMany).toHaveBeenCalledWith({
			where: { id: "m1", shotThumbnailsGeneration: "g2" },
			data: {
				shotThumbnails: {
					count: 3,
					width: 320,
					height: 180,
					generation: "g2",
					large: { width: 1280, height: 720 },
					blurhashes: [tinyHash, tinyHash, tinyHash],
				},
			},
		});
	});

	it("after publishing, deletes the older generations but keeps its own and newer ones", async () => {
		await shotThumbnails(job("g2") as never);
		expect(sharedStorage.deleteShotThumbnails).toHaveBeenCalledTimes(1);
		const [client, , mediaId, matches] = sharedStorage.deleteShotThumbnails.mock
			.calls[0]! as unknown as [unknown, unknown, string, (g: string | null) => boolean];
		expect([client, mediaId]).toEqual([s3Client, "m1"]);
		expect([null, "g1", "g2", "g3"].filter(matches)).toEqual([null, "g1"]);
	});

	it("doesn't render at all when a newer render was requested before it started", async () => {
		prisma.export.findUniqueOrThrow.mockResolvedValue(exportRow(3, "g3"));
		await shotThumbnails(job("g2") as never);
		expect(ffmpegLib.ffmpeg).not.toHaveBeenCalled();
		expect(prisma.media.updateMany).not.toHaveBeenCalled();
		expect(sharedStorage.deleteShotThumbnails).not.toHaveBeenCalled();
	});

	it("doesn't publish when it was overtaken while rendering, and deletes its own images", async () => {
		prisma.media.updateMany.mockResolvedValue({ count: 0 });
		await shotThumbnails(job("g2") as never);
		expect(sharedStorage.deleteShotThumbnails).toHaveBeenCalledTimes(1);
		const matches = sharedStorage.deleteShotThumbnails.mock.calls[0]![3] as unknown as (
			g: string | null,
		) => boolean;
		expect([null, "g1", "g2", "g3"].filter(matches)).toEqual(["g2"]);
	});

	it("an older render that finishes last leaves the newer one published", async () => {
		// a tiny database: the media's generation and what was published
		const db = {
			generation: "g1",
			snapshot: snapshot(3),
			published: null as unknown,
		};
		prisma.export.findUniqueOrThrow.mockImplementation(async () => ({
			timelineSnapshot: db.snapshot,
			media: { shotThumbnailsGeneration: db.generation },
		}));
		prisma.media.updateMany.mockImplementation(
			async ({ where, data }: { where: { shotThumbnailsGeneration: string }; data: object }) => {
				if (where.shotThumbnailsGeneration !== db.generation) return { count: 0 };
				db.published = (data as { shotThumbnails: unknown }).shotThumbnails;
				return { count: 1 };
			},
		);
		// g1 is still rendering when the cuts change to 5 shots (g2), whose render finishes first
		let release!: () => void;
		const g1Blocked = new Promise<void>((resolve) => (release = resolve));
		uploadDone.mockImplementationOnce(async () => {
			db.generation = "g2";
			db.snapshot = snapshot(5);
			await shotThumbnails(job("g2") as never);
			release();
		});
		const g1 = shotThumbnails(job("g1") as never);
		await g1Blocked;
		await g1;

		expect(db.published).toEqual({
			count: 5,
			width: 320,
			height: 180,
			generation: "g2",
			large: { width: 1280, height: 720 },
			blurhashes: Array(5).fill(tinyHash),
		});
		// g1 cleaned up its own images, g2 the ones older than itself
		const deleted = sharedStorage.deleteShotThumbnails.mock.calls.map(
			(c) => (c as unknown as [unknown, unknown, string, (g: string | null) => boolean])[3],
		);
		expect(deleted.map((matches) => ["g1", "g2"].filter(matches))).toEqual([["g1"], ["g1"]]);
	});

	it("renders both sizes and the blurhash frame in one ffmpeg run, on the extra pipes", async () => {
		await shotThumbnails(job() as never);
		const [args, , outputs]: [string[], unknown, number] = ffmpegLib.ffmpeg.mock.calls[0]!;
		expect(outputs).toBe(2);
		const graph = args[args.indexOf("-filter_complex") + 1]!;
		expect(graph).toContain("split=3");
		expect(graph).toContain("scale=320:180");
		expect(graph).toContain("scale=1280:720");
		expect(graph).toContain(`scale=${BLURHASH_WIDTH}:18`);
		expect(graph).toContain("format=rgba[tiny]");
		expect(args.slice(args.indexOf("[small]"))).toContain("pipe:1");
		expect(args.slice(args.indexOf("[large]"))).toContain("pipe:3");
		expect(args.slice(args.indexOf("[tiny]"))).toEqual([
			"[tiny]",
			"-frames:v",
			"1",
			"-f",
			"rawvideo",
			"pipe:4",
		]);
	});

	it("publishes null for a shot whose blurhash frame came out empty", async () => {
		ffmpegLib.ffmpeg.mockImplementationOnce(() => {
			const run = shotRun();
			return { ...run, outputs: [run.outputs[0]!, Readable.from([])] };
		});
		await shotThumbnails(job() as never);
		const published = prisma.media.updateMany.mock.calls.at(-1)![0].data.shotThumbnails;
		expect(published.blurhashes).toEqual([null, tinyHash, tinyHash]);
	});

	it("reports progress after each shot", async () => {
		const j = job();
		await shotThumbnails(j as never);
		expect(j.updateProgress.mock.calls.map(([p]) => p)).toEqual([1 / 3, 2 / 3, 1]);
	});

	it("renders every shot exactly once with at most 4 in parallel", async () => {
		prisma.export.findUniqueOrThrow.mockResolvedValue(exportRow(10));
		let running = 0;
		let maxRunning = 0;
		// counted by the small image: the large one is uploaded by the same render
		uploadDone.mockImplementation(async (key?: string) => {
			if (key?.endsWith("_large")) return;
			maxRunning = Math.max(maxRunning, ++running);
			await new Promise((resolve) => setTimeout(resolve, 5));
			running--;
		});
		await shotThumbnails(job() as never);
		expect(maxRunning).toBe(4);
		expect(new Set(uploads.map((u) => u.params.Key)).size).toBe(20);
		expect(ffmpegLib.ffmpeg).toHaveBeenCalledTimes(10);
	});

	it("stores a count of 0 for a timeline without shots", async () => {
		prisma.export.findUniqueOrThrow.mockResolvedValue(exportRow(0));
		await shotThumbnails(job() as never);
		expect(ffmpegLib.ffmpeg).not.toHaveBeenCalled();
		expect(prisma.media.updateMany.mock.calls[0]![0].data.shotThumbnails.count).toBe(0);
	});

	it("fails without storing the count when a render fails", async () => {
		ffmpegLib.ffmpeg.mockImplementation(() => shotRun(new Error("ffmpeg exited with code 1")));
		await expect(shotThumbnails(job() as never)).rejects.toThrow("ffmpeg exited");
		expect(prisma.media.updateMany).not.toHaveBeenCalled();
	});
});
