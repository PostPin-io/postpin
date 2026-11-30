import { Readable } from "node:stream";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ffmpegLib, prisma, resetMocks, sharedStorage } from "../handlers/mocks.ts";

vi.mock("../../src/lib/database.ts", async () => (await import("../handlers/mocks.ts")).database);
vi.mock("../../src/lib/storage.ts", async () => (await import("../handlers/mocks.ts")).storage);
vi.mock("../../src/lib/env.ts", async () => (await import("../handlers/mocks.ts")).env);
vi.mock("../../src/lib/ffmpeg.ts", async () => (await import("../handlers/mocks.ts")).ffmpegLib);
vi.mock(
	"@postpin-io/shared/storage",
	async () => (await import("../handlers/mocks.ts")).sharedStorage,
);

import { thumbnailBlurhash } from "../../src/migrations/thumbnail-blurhash.ts";
import { BLURHASH_WIDTH, blurhashOf } from "../../src/lib/blurhash.ts";

const frame = Buffer.alloc(BLURHASH_WIDTH * 18 * 4, 128);
const hash = blurhashOf(frame);
/** ffmpeg writing the raw frame, or failing for the URLs that contain `failFor` */
const fakeFfmpeg = (failFor?: string) =>
	ffmpegLib.ffmpeg.mockImplementation((args: string[]) => {
		const url = args[args.indexOf("-i") + 1]!;
		const fails = failFor && url.includes(failFor);
		return {
			stdout: Readable.from(fails ? [] : [frame]),
			outputs: [],
			done: fails ? Promise.reject(new Error("404")) : Promise.resolve(),
		};
	});
const progress = vi.fn(async (_fraction: number) => {});
const run = () => thumbnailBlurhash.run({ progress });

beforeEach(() => {
	resetMocks();
	progress.mockClear();
	for (const level of ["log", "warn", "error"] as const)
		vi.spyOn(console, level).mockImplementation(() => {});
	prisma.thumbnail.findMany.mockResolvedValue([]);
	sharedStorage.getPresignedUrl.mockImplementation(async (_c, _e, o) => {
		const { mediaId, type, generation, index } = o as {
			mediaId: string;
			type: string;
			generation?: string;
			index?: number;
		};
		return `https://s3/${mediaId}/${type}${generation ? `-${generation}` : ""}${index !== undefined ? `-${index}` : ""}`;
	});
	fakeFfmpeg();
});

describe("thumbnail-blurhash", () => {
	it("computes the thumbnails' hashes from their images, for those still without", async () => {
		prisma.thumbnail.findMany.mockResolvedValue([{ mediaId: "m1" }, { mediaId: "m2" }]);
		await run();

		expect(prisma.thumbnail.findMany).toHaveBeenCalledWith({
			where: { blurhash: null, status: "COMPLETED" },
			select: { mediaId: true },
		});
		const urls = ffmpegLib.ffmpeg.mock.calls.map(
			([args]: [string[]]) => args[args.indexOf("-i") + 1],
		);
		expect(urls.sort()).toEqual(["https://s3/m1/thumbnail", "https://s3/m2/thumbnail"]);
		expect(ffmpegLib.ffmpeg.mock.calls[0]![0]).toContain("rawvideo");
		expect(prisma.thumbnail.updateMany).toHaveBeenCalledWith({
			where: { mediaId: "m1", blurhash: null },
			data: { blurhash: hash },
		});
		expect(progress.mock.calls.at(-1)![0]).toBe(1);
	});

	it("skips a thumbnail whose image fails, and goes on with the others", async () => {
		prisma.thumbnail.findMany.mockResolvedValue([{ mediaId: "gone" }, { mediaId: "m2" }]);
		fakeFfmpeg("gone");
		await run();
		expect(prisma.thumbnail.updateMany).toHaveBeenCalledTimes(1);
		expect(prisma.thumbnail.updateMany.mock.calls[0]![0].where.mediaId).toBe("m2");
	});

	it("writes the shots' hashes onto the render they were computed from", async () => {
		prisma.$queryRaw.mockResolvedValue([
			{ id: "m1", shotThumbnails: { count: 3, width: 320, height: 180, generation: "g1" } },
		]);
		fakeFfmpeg("shotThumbnails-g1-1");
		await run();

		const urls = ffmpegLib.ffmpeg.mock.calls
			.map(([args]: [string[]]) => args[args.indexOf("-i") + 1])
			.sort();
		expect(urls).toEqual([
			"https://s3/m1/shotThumbnails-g1-0",
			"https://s3/m1/shotThumbnails-g1-1",
			"https://s3/m1/shotThumbnails-g1-2",
		]);
		const [strings, ...values] = prisma.$executeRaw.mock.calls[0]!;
		expect((strings as string[]).join("?")).toContain("jsonb_set");
		expect(values).toEqual([JSON.stringify([hash, null, hash]), "m1", "g1"]);
	});

	it("matches renders from before generations by a missing generation", async () => {
		prisma.$queryRaw.mockResolvedValue([
			{ id: "m1", shotThumbnails: { count: 1, width: 320, height: 180 } },
		]);
		await run();
		expect(prisma.$executeRaw.mock.calls[0]!.slice(1)).toEqual([
			JSON.stringify([hash]),
			"m1",
			null,
		]);
	});

	it("finishes with nothing to do", async () => {
		await run();
		expect(ffmpegLib.ffmpeg).not.toHaveBeenCalled();
		expect(prisma.$executeRaw).not.toHaveBeenCalled();
	});
});
