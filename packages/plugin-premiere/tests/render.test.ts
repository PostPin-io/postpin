import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pickRenderPreset } from "@postpin-io/plugin-uxp/exportPreset";
import { createRenderer } from "../src/premiere/render";

const adobe = vi.hoisted(() => {
	const listeners: Record<string, (event?: unknown) => void> = {};
	const encoder = {
		isAMEInstalled: true,
		launchEncoder: vi.fn(),
		exportSequence: vi.fn(async (_sequence: unknown, mode: string) => {
			if (mode === "queue") listeners.queue();
			return true;
		}),
		startBatchEncode: vi.fn(async () => {
			listeners.progress({ progressAmount: 0.5 });
			listeners.complete();
			return true;
		}),
	};
	return {
		encoder,
		sequence: {
			name: "Reel: 1",
			getInPoint: () => 1,
			getOutPoint: () => 99,
			createSetInPointAction: (point: number) => point,
			createSetOutPointAction: (point: number) => point,
		},
		active: vi.fn(),
		settings: vi.fn(),
		extension: vi.fn(),
		choose: vi.fn(),
		stat: vi.fn(),
		readdir: vi.fn(),
		ranges: vi.fn(),
		listeners,
	};
});

vi.mock("../src/host", () => ({
	ppro: {
		Constants: { ExportType: { IMMEDIATELY: "direct", QUEUE_TO_AME: "queue" } },
		EncoderManager: {
			getManager: () => adobe.encoder,
			getExportFileExtension: adobe.extension,
			EVENT_RENDER_QUEUE: "queue",
			EVENT_RENDER_PROGRESS: "progress",
			EVENT_RENDER_COMPLETE: "complete",
			EVENT_RENDER_ERROR: "error",
			EVENT_RENDER_CANCEL: "cancel",
		},
		EventManager: {
			addEventListener: (_encoder: unknown, key: string, handler: () => void) => {
				adobe.listeners[key] = handler;
			},
		},
	},
}));
vi.mock("@postpin-io/plugin-uxp/host", () => ({
	sep: "/",
	fs: { lstat: adobe.stat, readdir: adobe.readdir },
	uxp: {
		storage: {
			localFileSystem: {
				getPluginFolder: async () => ({ nativePath: "/plugin" }),
				getFileForOpening: adobe.choose,
			},
		},
	},
}));
vi.mock("@postpin-io/plugin-uxp/output", () => ({ outputFolder: async () => "/movies" }));
vi.mock("@postpin-io/plugin-uxp/settings", () => ({ settingsStore: { read: adobe.settings } }));
vi.mock("../src/premiere/active", () => ({ getActive: adobe.active }));
vi.mock("../src/premiere/time", () => ({
	getTiming: async () => ({}),
	toTickTime: (n: number) => n,
}));
vi.mock("../src/premiere/markers", () => ({
	transact: (_project: unknown, _name: string, build: (add: (n: number) => void) => void) =>
		build(adobe.ranges),
}));

const options = { preset: "/presets/Master.epr", targetDir: "/out/", filename: "Master" };
const range = { start: 20, end: 50 };

describe("Premiere disk render", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.useFakeTimers();
		adobe.encoder.isAMEInstalled = true;
		adobe.active.mockResolvedValue({ project: {}, sequence: adobe.sequence });
		adobe.settings.mockResolvedValue({ useMediaEncoder: false });
		adobe.extension.mockResolvedValue(".mov");
		adobe.stat.mockResolvedValue({ size: 1024 });
		adobe.readdir.mockResolvedValue([]);
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	it("picks one epr file and returns an empty path on cancel", async () => {
		adobe.choose.mockResolvedValueOnce(null).mockResolvedValueOnce({ nativePath: options.preset });
		expect(await pickRenderPreset()).toBe("");
		expect(adobe.choose).toHaveBeenCalledWith({ types: ["epr"] });
		expect(await pickRenderPreset()).toBe(options.preset);
	});

	it("keeps the review preset separate and reuses the sequence, range and direct export setting", async () => {
		const renderer = createRenderer();
		const progress = vi.fn();
		await renderer.renderPreview(progress, range);
		adobe.active.mockResolvedValue({ project: {}, sequence: { name: "Other" } });
		adobe.settings.mockResolvedValue({ useMediaEncoder: true });
		expect(await renderer.renderToDisk({ ...options, range }, progress)).toBe("/out/Master.mov");
		expect(adobe.encoder.exportSequence.mock.calls).toEqual([
			[
				adobe.sequence,
				"direct",
				expect.stringMatching(/^\/movies\/postpin-preview-\d+\.mp4$/),
				"/plugin/presets/postpin-preview.epr",
				false,
			],
			[adobe.sequence, "direct", "/out/Master.mov", options.preset, false],
		]);
		expect(adobe.ranges.mock.calls.flat()).toEqual([20, 50, 1, 99, 20, 50, 1, 99]);
		expect(adobe.extension).toHaveBeenCalledWith(adobe.sequence, options.preset);
		expect(progress).toHaveBeenLastCalledWith(expect.objectContaining({ percent: 100 }));
	});

	it("queues both renders in Media Encoder, including progress and the preset extension", async () => {
		adobe.settings.mockResolvedValue({ useMediaEncoder: true });
		adobe.extension.mockResolvedValue("mxf");
		const renderer = createRenderer();
		const preview = renderer.renderPreview(vi.fn());
		await vi.advanceTimersByTimeAsync(1100);
		await preview;
		const progress = vi.fn();
		const disk = renderer.renderToDisk({ ...options, filename: "" }, progress);
		await vi.advanceTimersByTimeAsync(1100);
		expect(await disk).toBe("/out/Reel_ 1.mxf");
		expect(adobe.encoder.startBatchEncode).toHaveBeenCalledTimes(2);
		expect(adobe.encoder.exportSequence).toHaveBeenLastCalledWith(
			adobe.sequence,
			"queue",
			"/out/Reel_ 1.mxf",
			options.preset,
			true,
		);
		expect(progress.mock.calls.map(([p]) => p.percent)).toEqual([0, 50, 100]);
	});

	it("falls back to Premiere without AME and keeps existing files", async () => {
		adobe.settings.mockResolvedValue({ useMediaEncoder: true });
		adobe.encoder.isAMEInstalled = false;
		adobe.readdir.mockResolvedValue(["MASTER.MOV", "Master (2).mov"]);
		const result = await createRenderer().renderToDisk(
			{ ...options, filename: "Master.mov" },
			vi.fn(),
		);
		expect(result).toBe("/out/Master (3).mov");
		expect(adobe.encoder.exportSequence).toHaveBeenCalledWith(
			adobe.sequence,
			"direct",
			result,
			options.preset,
			true,
		);
	});

	it("rejects paths in the file name and unavailable presets before rendering", async () => {
		const renderer = createRenderer();
		await expect(
			renderer.renderToDisk({ ...options, filename: "../outside" }, vi.fn()),
		).rejects.toThrow("file name");
		adobe.stat.mockRejectedValueOnce(new Error("Missing file"));
		await expect(renderer.renderToDisk(options, vi.fn())).rejects.toThrow("preset");
		adobe.extension.mockResolvedValue("");
		await expect(renderer.renderToDisk(options, vi.fn())).rejects.toThrow("extension");
		expect(adobe.encoder.exportSequence).not.toHaveBeenCalled();
	});

	it("restores In/Out after an export failure and checks that the file was written", async () => {
		const renderer = createRenderer();
		adobe.encoder.exportSequence.mockResolvedValueOnce(false);
		await expect(renderer.renderToDisk({ ...options, range }, vi.fn())).rejects.toThrow(
			"export the sequence",
		);
		expect(adobe.ranges.mock.calls.flat()).toEqual([20, 50, 1, 99]);
		adobe.stat.mockResolvedValueOnce({ size: 1024 }).mockResolvedValueOnce({ size: 0 });
		await expect(renderer.renderToDisk(options, vi.fn())).rejects.toThrow("didn't write");
	});
});
