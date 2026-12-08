import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma, resetMocks } from "../handlers/mocks.ts";

const queue = vi.hoisted(() => ({ addBulk: vi.fn() }));

vi.mock("../../src/lib/database.ts", async () => (await import("../handlers/mocks.ts")).database);
vi.mock("../../src/lib/storage.ts", async () => (await import("../handlers/mocks.ts")).storage);
vi.mock("../../src/lib/env.ts", async () => (await import("../handlers/mocks.ts")).env);
vi.mock("../../src/lib/ffmpeg.ts", async () => (await import("../handlers/mocks.ts")).ffmpegLib);
vi.mock(
	"@postpin-io/shared/storage",
	async () => (await import("../handlers/mocks.ts")).sharedStorage,
);
vi.mock("@postpin-io/shared/queue", async (importOriginal) => ({
	...(await importOriginal<typeof import("@postpin-io/shared/queue")>()),
	getQueue: () => queue,
}));

import { sharperSeekSprites } from "../../src/migrations/sharper-seek-sprites.ts";

const progress = vi.fn(async (_fraction: number) => {});
const run = () => sharperSeekSprites.run({ progress });

beforeEach(() => {
	resetMocks();
	queue.addBulk.mockClear();
	progress.mockClear();
	vi.spyOn(console, "log").mockImplementation(() => {});
});

describe("sharperSeekSprites", () => {
	it("queues the sprites with tiles smaller than now to render again", async () => {
		prisma.$queryRaw.mockResolvedValue([{ id: "m1" }, { id: "m2" }]);
		await run();
		// the long side compared with the current tile size
		const [strings, ...values] = prisma.$queryRaw.mock.calls[0]!;
		expect((strings as string[]).join("?")).toContain("GREATEST");
		expect(values).toEqual([320]);
		const jobs = queue.addBulk.mock.calls[0]![0];
		expect(jobs).toEqual([
			expect.objectContaining({ name: "seekSprites", data: { mediaId: "m1" } }),
			expect.objectContaining({ name: "seekSprites", data: { mediaId: "m2" } }),
		]);
		// fixed ids: running it again after an interruption adds nothing twice
		expect(jobs.map((j: { opts: { jobId: string } }) => j.opts.jobId)).toEqual([
			"sharper-sprites-m1",
			"sharper-sprites-m2",
		]);
		expect(progress).toHaveBeenLastCalledWith(1);
	});

	it("queues nothing when every media has the new sprites", async () => {
		prisma.$queryRaw.mockResolvedValue([]);
		await run();
		expect(queue.addBulk).not.toHaveBeenCalled();
		expect(progress).toHaveBeenLastCalledWith(1);
	});
});
