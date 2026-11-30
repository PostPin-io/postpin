import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeJob } from "../helpers.ts";
import { prisma, resetMocks } from "./mocks.ts";

vi.mock("../../src/lib/database.ts", async () => (await import("./mocks.ts")).database);
// the real list pulls in storage and ffmpeg; the tests pass their own
vi.mock("../../src/migrations/index.ts", () => ({ dataMigrations: [] }));

import { dataMigrations } from "../../src/handlers/dataMigrations.ts";
import type { DataMigration } from "../../src/migrations/index.ts";

const migration = (name: string, run: DataMigration["run"] = async () => {}) => ({
	name,
	run: vi.fn(run),
});
const job = () => fakeJob("dataMigrations", {});
const finished = (...names: string[]) =>
	prisma.dataMigration.findMany.mockResolvedValue(names.map((name) => ({ name })));

beforeEach(() => {
	resetMocks();
	vi.spyOn(console, "log").mockImplementation(() => {});
	vi.spyOn(console, "error").mockImplementation(() => {});
	finished();
});

describe("dataMigrations", () => {
	it("runs the unfinished ones in order and marks each finished", async () => {
		finished("a");
		const order: string[] = [];
		const a = migration("a");
		const b = migration("b", async () => void order.push("b"));
		const c = migration("c", async () => void order.push("c"));

		const result = await dataMigrations(job() as never, [a, b, c]);

		expect(a.run).not.toHaveBeenCalled();
		expect(order).toEqual(["b", "c"]);
		expect(result).toEqual({ ran: ["b", "c"] });
		expect(prisma.dataMigration.upsert).toHaveBeenCalledWith(
			expect.objectContaining({ where: { name: "b" }, create: { name: "b" } }),
		);
		const finishedNames = prisma.dataMigration.update.mock.calls
			.filter(([arg]) => arg.data.finishedAt)
			.map(([arg]) => arg.where.name);
		expect(finishedNames).toEqual(["b", "c"]);
	});

	it("clears the error of an earlier run when it starts again", async () => {
		await dataMigrations(job() as never, [migration("a")]);
		expect(prisma.dataMigration.upsert.mock.calls[0]![0].update).toMatchObject({ error: null });
	});

	it("stores the error, stops and fails the job when one fails", async () => {
		const b = migration("b");
		const a = migration("a", async () => {
			throw new Error("bucket gone");
		});

		await expect(dataMigrations(job() as never, [a, b])).rejects.toThrow("bucket gone");

		expect(b.run).not.toHaveBeenCalled();
		const [arg] = prisma.dataMigration.update.mock.calls[0]!;
		expect(arg.where).toEqual({ name: "a" });
		expect(arg.data.error).toContain("bucket gone");
		expect(arg.data.finishedAt).toBeUndefined();
	});

	it("reports progress across all pending migrations", async () => {
		const j = job();
		const half = async ({ progress }: { progress(f: number): Promise<void> }) => progress(0.5);
		await dataMigrations(j as never, [migration("a", half), migration("b", half)]);
		expect(j.updateProgress.mock.calls.map(([p]) => p)).toEqual([0.25, 0.75]);
	});

	it("does nothing when everything finished", async () => {
		finished("a");
		const a = migration("a");
		expect(await dataMigrations(job() as never, [a])).toEqual({ ran: [] });
		expect(prisma.dataMigration.upsert).not.toHaveBeenCalled();
	});
});
