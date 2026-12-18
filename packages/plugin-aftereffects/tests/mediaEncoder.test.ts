import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { encode, type Request } from "../src/ame/encode";
import { receive, sendToMediaEncoder } from "../src/ame/channel";

const { files, fs } = vi.hoisted(() => {
	const files = new Map<string, string>();
	const fs = {
		mkdir: vi.fn(),
		lstat: vi.fn(async () => ({ size: 123 })),
		readdir: async () => [...files.keys()].map((path) => path.split("/").pop()),
		writeFile: async (name: string, value: string) => files.set(name, value),
		readFile: async (name: string) => files.get(name),
		unlink: async (name: string) => files.delete(name),
		rename: async (from: string, to: string) => {
			if (!files.has(from)) throw new Error("Already claimed");
			files.set(to, files.get(from)!);
			files.delete(from);
		},
	};
	return { files, fs };
});
vi.mock("@postpin-io/plugin-uxp/host", () => ({ fs, os: { homedir: () => "/home" }, sep: "/" }));

const request: Request = {
	project: "/projects/Review.aep",
	compId: "comp-guid",
	preset: "/presets/Delivery.epr",
	targetDir: "/masters/",
	filename: "Final.mov",
};

function encoder() {
	const job = {
		STATUS_DONE: 1,
		STATUS_DONE_WARNING: 2,
		getStatus: vi.fn(() => 1),
		isInFinalState: vi.fn(() => true),
		getErrorText: () => "Stopped by user",
		getEncodeProgress: () => 35,
		getOutputFilesAfterExport: () => ["/masters/Final_1.mov"],
		getOutputFilePath: () => "/masters/Final.mov",
	};
	const app = {
		TickTime: { createWithSeconds: (t: number) => ({ seconds: t }) },
		RenderOptions: class {
			static WORKAREATYPE_ENTIRE_SEQUENCE = 7;
			setOverwriteOutputFile = vi.fn();
			setWorkAreaType = vi.fn();
			setCustomInAndOutPoints = vi.fn();
		},
		RenderQueue: {
			renderProjectItem: vi.fn(
				async (
					_project: string,
					_id: string,
					_preset: string,
					_path: string,
					_options: unknown,
				) => ({ result: 0, message: "", jobId: "job" }),
			),
			getJob: vi.fn(() => job),
		},
	};
	return { app, job };
}

describe("Media Encoder disk render", () => {
	beforeEach(() => {
		vi.useFakeTimers();
		files.clear();
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	it("sends the composition, selected preset and range to AME and reports its actual output", async () => {
		const { app, job } = encoder();
		job.isInFinalState.mockReturnValueOnce(false);
		const progress = vi.fn();
		const result = encode(app, { ...request, span: { start: 10, duration: 1.5 } }, progress);
		await vi.advanceTimersByTimeAsync(800);
		expect(await result).toBe("/masters/Final_1.mov");
		const [project, id, preset, path, options] = app.RenderQueue.renderProjectItem.mock.calls[0]!;
		expect([project, id, preset, path]).toEqual([
			request.project,
			request.compId,
			request.preset,
			"/masters/Final.mov",
		]);
		const renderOptions = options as InstanceType<typeof app.RenderOptions>;
		expect(renderOptions.setOverwriteOutputFile).toHaveBeenCalledWith(false);
		expect(renderOptions.setCustomInAndOutPoints).toHaveBeenCalledWith(
			{ seconds: 10 },
			{ seconds: 11.5 },
		);
		expect(app.RenderQueue.getJob).toHaveBeenCalledWith("job");
		expect(progress).toHaveBeenCalledWith(35);
	});

	it("renders the entire comp by default and propagates a stopped job", async () => {
		const { app, job } = encoder();
		job.getStatus.mockReturnValue(3);
		await expect(encode(app, request, vi.fn())).rejects.toThrow("Stopped by user");
		const options = app.RenderQueue.renderProjectItem.mock.calls[0]![4] as InstanceType<
			typeof app.RenderOptions
		>;
		expect(options.setWorkAreaType).toHaveBeenCalledWith(
			app.RenderOptions.WORKAREATYPE_ENTIRE_SEQUENCE,
		);
	});

	it("rejects invalid names, templates and ranges before starting a render", async () => {
		const { app } = encoder();
		for (const bad of [
			{ filename: "../master.mov" },
			{ filename: "master" },
			{ preset: "Lossless" },
			{ span: { start: 1, duration: 0 } },
		]) {
			await expect(encode(app, { ...request, ...bad }, vi.fn())).rejects.toThrow();
		}
		expect(app.RenderQueue.renderProjectItem).not.toHaveBeenCalled();
	});

	it("only lets one panel claim the job and cleans up the local exchange", async () => {
		const progress = vi.fn();
		const reply = sendToMediaEncoder(request, progress);
		await vi.advanceTimersByTimeAsync(10);
		const run = vi.fn(async (_data: Request, report: (value: number) => void) => {
			report(53);
			await new Promise((resolve) => setTimeout(resolve, 3000));
			return "/masters/Final.mov";
		});
		const panels = Promise.all([receive(run), receive(run)]);
		await vi.advanceTimersByTimeAsync(4000);
		await panels;
		expect(run).toHaveBeenCalledTimes(1);
		expect(run).toHaveBeenCalledWith(request, expect.any(Function));
		expect(progress).toHaveBeenCalledWith(53);
		expect(await reply).toBe("/masters/Final.mov");
		expect(files.size).toBe(0);
	});
	it("never queues a timed-out request when the panel opens later", async () => {
		const reply = expect(sendToMediaEncoder(request, vi.fn())).rejects.toThrow(
			"Open the PostPin panel",
		);
		await vi.advanceTimersByTimeAsync(16000);
		await reply;
		const run = vi.fn();
		await receive(run);
		expect(run).not.toHaveBeenCalled();
		expect(files.size).toBe(0);
	});
	it("returns AME's reason for rejecting a job", async () => {
		const reply = expect(sendToMediaEncoder(request, vi.fn())).rejects.toThrow("Preset missing");
		await vi.advanceTimersByTimeAsync(5);
		await expect(
			receive(async () => {
				throw { message: "Preset missing" };
			}),
		).rejects.toThrow("Preset missing");
		await vi.advanceTimersByTimeAsync(500);
		await reply;
		expect(files.size).toBe(0);
	});
});
