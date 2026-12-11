import { DelayedError } from "bullmq";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { env as testEnv } from "../helpers.ts";
import { prisma, resetMocks } from "../handlers/mocks.ts";

const env = vi.hoisted(() => ({ env: {} as Record<string, unknown> }));
vi.mock("../../src/lib/database.ts", async () => (await import("../handlers/mocks.ts")).database);
vi.mock("../../src/lib/storage.ts", async () => (await import("../handlers/mocks.ts")).storage);
vi.mock("../../src/lib/env.ts", () => env);

import { delegate, type Delegable } from "../../src/lib/delegation.ts";

const NOW = new Date("2026-12-09T12:00:00Z");

function job() {
	return {
		id: "7",
		queueName: "media-light",
		data: { mediaId: "m1" },
		updateProgress: vi.fn(async () => {}),
		moveToDelayed: vi.fn(async () => {}),
	};
}

/** A step whose local run returns "local", and whose apply passes the output through */
function step(apply = vi.fn(async (_job: unknown, _p: unknown, output: unknown) => output)) {
	const local = vi.fn(async () => "local");
	return {
		def: {
			step: "probe",
			prepare: vi.fn(async () => ({ input: { source: { kind: "original" } }, outputs: [] })),
			local,
			apply,
		} as unknown as Delegable<"probe", never, unknown>,
		local,
		apply,
	};
}

const org = {
	timeline: { project: { organization: { id: "org", allowDesktopWorkers: true } } },
};

function task(fields: Record<string, unknown>, steps: Record<string, unknown>[] = []) {
	return {
		id: "t1",
		mediaId: "m1",
		status: "CLAIMED",
		leaseUntil: new Date(NOW.getTime() + 60_000),
		pendingSince: NOW,
		updatedAt: NOW,
		steps,
		...fields,
	};
}

beforeEach(() => {
	resetMocks();
	vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
	env.env = { ...testEnv, REMOTE_WORKER_TIMEOUT: 120 };
	prisma.export.findUnique.mockResolvedValue(org);
	prisma.processingWorker.count.mockResolvedValue(1);
	vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("delegate", () => {
	it("runs here when remote workers are off", async () => {
		env.env = { ...testEnv, REMOTE_WORKER_TIMEOUT: 0 };
		const { def, local } = step();
		await expect(delegate(job() as never, "tok", def)).resolves.toBe("local");
		expect(local).toHaveBeenCalled();
		expect(prisma.processingTask.findUnique).not.toHaveBeenCalled();
	});

	it("runs here without a task when no remote worker is online", async () => {
		prisma.processingTask.findUnique.mockResolvedValue(null);
		prisma.processingWorker.count.mockResolvedValue(0);
		const { def, local } = step();
		await expect(delegate(job() as never, "tok", def)).resolves.toBe("local");
		expect(local).toHaveBeenCalled();
		expect(prisma.processingTask.create).not.toHaveBeenCalled();
	});

	it("opens a task and a step, then waits, while a remote worker is online", async () => {
		prisma.processingTask.findUnique
			.mockResolvedValueOnce(null)
			.mockResolvedValueOnce(task({ status: "PENDING" }));
		const j = job();
		const { def, local } = step();
		await expect(delegate(j as never, "tok", def)).rejects.toBeInstanceOf(DelayedError);
		expect(prisma.processingTask.create).toHaveBeenCalledWith({
			data: { mediaId: "m1", organizationId: "org", status: "PENDING", pendingSince: NOW },
		});
		expect(prisma.processingStep.upsert).toHaveBeenCalledWith(
			expect.objectContaining({
				create: expect.objectContaining({
					taskId: "t1",
					jobKey: "media-light:7",
					name: "probe",
					outputs: [],
				}),
			}),
		);
		expect(j.moveToDelayed).toHaveBeenCalledWith(NOW.getTime() + 5000, "tok");
		expect(local).not.toHaveBeenCalled();
	});

	it("keeps waiting while the remote worker runs the step, passing on its progress", async () => {
		prisma.processingTask.findUnique.mockResolvedValue(
			task({}, [{ id: "s1", status: "RUNNING", progress: 0.4 }]),
		);
		const j = job();
		await expect(delegate(j as never, "tok", step().def)).rejects.toBeInstanceOf(DelayedError);
		expect(j.updateProgress).toHaveBeenCalledWith(0.4);
	});

	it("stores the remote result once the step is done", async () => {
		const input = { input: { source: { kind: "original" } }, outputs: [] };
		prisma.processingTask.findUnique.mockResolvedValue(
			task({}, [{ id: "s1", status: "COMPLETED", input, result: { streams: [] } }]),
		);
		const { def, local, apply } = step();
		await expect(delegate(job() as never, "tok", def)).resolves.toEqual({ streams: [] });
		expect(apply).toHaveBeenCalledWith(expect.anything(), input, { streams: [] }, true);
		expect(local).not.toHaveBeenCalled();
	});

	it("runs a step here when its remote result doesn't check out", async () => {
		prisma.processingTask.findUnique.mockResolvedValue(
			task({}, [{ id: "s1", status: "COMPLETED", input: {}, result: { bad: true } }]),
		);
		const apply = vi.fn(async (_job: unknown, _p: unknown, output: unknown, remote: boolean) => {
			if (remote) throw new Error("wrong size");
			return output;
		});
		const { def, local } = step(apply as never);
		await expect(delegate(job() as never, "tok", def)).resolves.toBe("local");
		expect(prisma.processingStep.update).toHaveBeenCalledWith({
			where: { id: "s1" },
			data: { status: "FAILED", error: "Rejected: wrong size" },
		});
		expect(local).toHaveBeenCalled();
	});

	it("runs a step here when it failed remotely", async () => {
		prisma.processingTask.findUnique.mockResolvedValue(task({}, [{ id: "s1", status: "FAILED" }]));
		const { def, local } = step();
		await expect(delegate(job() as never, "tok", def)).resolves.toBe("local");
		expect(local).toHaveBeenCalled();
	});

	it("takes over when nobody claimed the media in time", async () => {
		prisma.processingTask.findUnique.mockResolvedValue(
			task({ status: "PENDING", pendingSince: new Date(NOW.getTime() - 121_000) }),
		);
		const { def, local } = step();
		await expect(delegate(job() as never, "tok", def)).resolves.toBe("local");
		expect(prisma.processingTask.updateMany).toHaveBeenCalledWith({
			where: { id: "t1", status: "PENDING" },
			data: { status: "LOCAL" },
		});
		expect(local).toHaveBeenCalled();
	});

	it("takes over when the remote worker's lease ran out", async () => {
		const leaseUntil = new Date(NOW.getTime() - 1);
		prisma.processingTask.findUnique.mockResolvedValue(task({ leaseUntil }));
		const { def, local } = step();
		await expect(delegate(job() as never, "tok", def)).resolves.toBe("local");
		expect(prisma.processingTask.updateMany).toHaveBeenCalledWith({
			where: { id: "t1", status: "CLAIMED", leaseUntil },
			data: { status: "LOCAL", workerId: null, leaseUntil: null },
		});
		expect(local).toHaveBeenCalled();
	});

	it("runs here when looking up the route fails", async () => {
		prisma.processingTask.findUnique.mockRejectedValue(new Error("db down"));
		vi.spyOn(console, "error").mockImplementation(() => {});
		const { def, local } = step();
		await expect(delegate(job() as never, "tok", def)).resolves.toBe("local");
		expect(local).toHaveBeenCalled();
	});

	it("ends the job with `skip` without running anything", async () => {
		env.env = { ...testEnv, REMOTE_WORKER_TIMEOUT: 0 };
		const { def, local, apply } = step();
		(def.prepare as ReturnType<typeof vi.fn>).mockResolvedValue({ skip: "nothing" });
		await expect(delegate(job() as never, "tok", def)).resolves.toBe("nothing");
		expect(local).not.toHaveBeenCalled();
		expect(apply).not.toHaveBeenCalled();
	});
});
