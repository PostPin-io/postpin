import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeJob } from "../helpers.ts";
import { ffmpegLib, prisma, resetMocks } from "./mocks.ts";

const queue = vi.hoisted(() => ({ add: vi.fn(), addBulk: vi.fn() }));

vi.mock("../../src/lib/database.ts", async () => (await import("./mocks.ts")).database);
vi.mock("../../src/lib/storage.ts", async () => (await import("./mocks.ts")).storage);
vi.mock("../../src/lib/env.ts", async () => (await import("./mocks.ts")).env);
vi.mock("../../src/lib/ffmpeg.ts", async (importOriginal) => ({
	...(await import("./mocks.ts")).ffmpegLib,
	probedRotation: (await importOriginal<typeof import("../../src/lib/ffmpeg.ts")>()).probedRotation,
}));
vi.mock("@postpin-io/shared/queue", async (importOriginal) => ({
	...(await importOriginal<typeof import("@postpin-io/shared/queue")>()),
	getQueue: () => queue,
}));

import { queueReorientBackfill, reorient } from "../../src/handlers/reorient.ts";

const job = () => fakeJob("reorient", { mediaId: "m1" }) as never;
const media = (rotation: number | null = null, reorientPending = false) => ({
	reorientPending,
	seekSprites: { tileWidth: 160 },
	shotThumbnails: { count: 3 },
	original: { id: "orig-1", width: 1920, height: 1080, rotation },
	export: { timelineSnapshot: { tracks: [] } },
});
const probeResult = (width: number, height: number, rotation?: number) => ({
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

beforeEach(() => {
	resetMocks();
	queue.add.mockReset().mockResolvedValue({});
	queue.addBulk.mockReset().mockResolvedValue([]);
	prisma.media.findUnique.mockResolvedValue(media());
});

const updates = () => prisma.media.update.mock.calls.map(([args]) => args.data);

describe("reorient", () => {
	it("stores the rotation and renders a vertical video's sprites and shot thumbnails again", async () => {
		ffmpegLib.ffprobe.mockResolvedValue(probeResult(1920, 1080, -90));
		await expect(reorient(job())).resolves.toEqual({ portrait: true });
		const generation = updates()[1].shotThumbnailsGeneration;
		expect(generation).toEqual(expect.any(String));
		expect(updates()).toEqual([
			{ reorientPending: true, original: { update: { rotation: -90 } } },
			{ shotThumbnailsGeneration: generation },
			{ reorientPending: false },
		]);
		expect(queue.add.mock.calls.map(([name, data, opts]) => [name, data, opts.jobId])).toEqual([
			["seekSprites", { mediaId: "m1" }, "reorient-sprites-m1"],
			["shotThumbnails", { mediaId: "m1", generation }, `reorient-shots-m1-${generation}`],
		]);
	});

	it("stores 0 for landscape video and renders nothing", async () => {
		ffmpegLib.ffprobe.mockResolvedValue(probeResult(1920, 1080));
		await expect(reorient(job())).resolves.toEqual({ portrait: false });
		expect(updates()).toEqual([
			{ reorientPending: true, original: { update: { rotation: 0 } } },
			{ reorientPending: false },
		]);
		expect(queue.add).not.toHaveBeenCalled();
	});

	it("skips media whose rotation is known already", async () => {
		prisma.media.findUnique.mockResolvedValue(media(0));
		await reorient(job());
		expect(ffmpegLib.ffprobe).not.toHaveBeenCalled();
		expect(queue.add).not.toHaveBeenCalled();
		expect(prisma.media.update).not.toHaveBeenCalled();
	});

	it("leaves the media pending when queueing the renders fails", async () => {
		ffmpegLib.ffprobe.mockResolvedValue(probeResult(1080, 1920));
		queue.add.mockRejectedValue(new Error("redis gone"));
		await expect(reorient(job())).rejects.toThrow("redis gone");
		expect(updates()).not.toContainEqual({ reorientPending: false });
	});

	it("queues the renders of an earlier attempt again from the stored rotation", async () => {
		prisma.media.findUnique.mockResolvedValue(media(90, true));
		await expect(reorient(job())).resolves.toEqual({ portrait: true });
		expect(ffmpegLib.ffprobe).not.toHaveBeenCalled();
		expect(queue.add.mock.calls.map(([name]) => name)).toEqual(["seekSprites", "shotThumbnails"]);
		expect(updates().at(-1)).toEqual({ reorientPending: false });
	});

	it("only renders the images the media had", async () => {
		prisma.media.findUnique.mockResolvedValue({ ...media(), seekSprites: null, export: null });
		ffmpegLib.ffprobe.mockResolvedValue(probeResult(1080, 1920));
		await reorient(job());
		expect(queue.add).not.toHaveBeenCalled();
		expect(updates()).not.toContainEqual(
			expect.objectContaining({ shotThumbnailsGeneration: expect.anything() }),
		);
	});
});

describe("queueReorientBackfill", () => {
	it("queues one job per media without a stored rotation or with pending renders", async () => {
		prisma.media.findMany.mockResolvedValue([{ id: "m1" }, { id: "m2" }]);
		await expect(queueReorientBackfill()).resolves.toBe(2);
		expect(prisma.media.findMany).toHaveBeenCalledWith({
			where: {
				OR: [{ status: "COMPLETED", original: { rotation: null } }, { reorientPending: true }],
			},
			select: { id: true },
		});
		const jobs = queue.addBulk.mock.calls[0]![0];
		expect(jobs.map((j: { opts: { jobId: string } }) => j.opts.jobId)).toEqual([
			"reorient-m1",
			"reorient-m2",
		]);
		// retried, and removed after the last failure so the next start can queue it again
		expect(jobs[0].opts).toMatchObject({ attempts: 3, removeOnFail: true });
	});

	it("queues nothing when every media is done", async () => {
		prisma.media.findMany.mockResolvedValue([]);
		await expect(queueReorientBackfill()).resolves.toBe(0);
		expect(queue.addBulk).not.toHaveBeenCalled();
	});
});
