import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeHost } from "./fakes.ts";

const api = vi.hoisted(() => ({
	createExport: vi.fn(),
	initUpload: vi.fn(),
	initProxyUploads: vi.fn(),
	completeProxies: vi.fn(),
	completeUpload: vi.fn(),
	resumeUpload: vi.fn(),
	abortUpload: vi.fn(),
	getConfig: vi.fn(),
	reportUploadProgress: vi.fn(),
}));
vi.mock("@postpin-io/api-client-ts", () => api);

import {
	cancelFileUpload,
	exportNameOf,
	newFileUpload,
	runFileUpload,
	type FileUpload,
} from "../src/fileUpload.ts";
import type { Client } from "@postpin-io/api-client-ts/client";
import type { HostBridge, ProbedMedia } from "../src/bridge.ts";
import { PROXY_RENDITIONS, renditionQuality } from "@postpin-io/shared/media/hls";

const client = {} as Client;
const MiB = 1024 * 1024;
const exportPath = { projectId: "p1", timelineId: "t1", exportId: "exp-1" };
const hls = { segments: [{ length: 10, offset: 0, duration: 2 }], initLength: 5 };
const probe: ProbedMedia = {
	width: 1920,
	height: 1080,
	rotation: null,
	hasAudio: true,
	duration: 4,
	timing: { fps: 25, timecode: "10:00:00:00", frameCount: 100, durationSeconds: 4 },
};

let host: ReturnType<typeof fakeHost> & {
	probe: ReturnType<typeof vi.fn>;
	transcode: ReturnType<typeof vi.fn>;
	removeFile: ReturnType<typeof vi.fn>;
};
let saved: FileUpload[];
let onReviewable: ReturnType<typeof vi.fn>;
let onReviewEncoder: ReturnType<typeof vi.fn>;

const fresh = () =>
	newFileUpload({
		filePath: "/videos/Spot 3.final.mov",
		fileSize: 100 * MiB,
		projectId: "p1",
		timelineId: "t1",
		cutLevel: "medium",
	});
const run = (upload: FileUpload = fresh()) =>
	runFileUpload(upload, {
		host: host as unknown as HostBridge,
		client,
		save: (u) => saved.push(u),
		onReviewable,
		onReviewEncoder,
	});
const last = () => saved.at(-1)!;
// a 1080p file gets both
const renditions = PROXY_RENDITIONS.filter((r) => [1080, 720].includes(renditionQuality(r)));
const config = (mode: "plugin" | "server") =>
	api.getConfig.mockResolvedValue({
		data: {
			apiVersion: 1,
			serverRelease: "1.0.0",
			transcode: { mode, renditions, audio: { codec: "aac", bitRate: 128_000 } },
		},
	});

beforeEach(() => {
	host = {
		...fakeHost(),
		getFileSize: vi.fn(async (path: string) => (path.startsWith("/tmp/") ? 10 * MiB : 100 * MiB)),
		probe: vi.fn(async () => probe),
		// two renditions, whatever the server asks for
		transcode: vi.fn(async () => [
			{ path: "/tmp/postpin-a/1080p.mp4", hls, bytes: 10 * MiB, encoder: "libx264" },
			{ path: "/tmp/postpin-a/720p.mp4", hls, bytes: 10 * MiB, encoder: "libx264" },
		]),
		removeFile: vi.fn(async () => {}),
	};
	saved = [];
	onReviewable = vi.fn();
	onReviewEncoder = vi.fn();
	for (const fn of Object.values(api)) fn.mockReset();
	config("plugin");
	api.createExport.mockResolvedValue({ data: { id: "exp-1" } });
	api.initUpload.mockResolvedValue({
		data: {
			uploadId: "up-1",
			partSize: 32 * MiB,
			parts: [{ partNumber: 1, url: "https://s3/o1" }],
		},
	});
	api.initProxyUploads.mockResolvedValue({
		data: {
			proxies: [
				{
					proxyId: "px1",
					uploadId: "pu1",
					partSize: 32 * MiB,
					parts: [{ partNumber: 1, url: "a" }],
				},
				{
					proxyId: "px2",
					uploadId: "pu2",
					partSize: 32 * MiB,
					parts: [{ partNumber: 1, url: "b" }],
				},
			],
		},
	});
	api.completeProxies.mockResolvedValue({ data: undefined, response: { status: 204 } });
	api.completeUpload.mockResolvedValue({ data: { transcodedBy: "server" } });
	api.abortUpload.mockResolvedValue({ data: undefined });
});

describe("exportNameOf", () => {
	it("drops the extension only", () => {
		expect(exportNameOf("Spot 3.final.mov")).toBe("Spot 3.final");
		expect(exportNameOf("README")).toBe("README");
		expect(exportNameOf(".mov")).toBe(".mov");
	});
});

describe("runFileUpload", () => {
	it("uploads the review versions first, so the export can be reviewed, then the original", async () => {
		api.completeUpload.mockResolvedValue({ data: { transcodedBy: "plugin" } });
		await expect(run()).resolves.toEqual({ exportId: "exp-1" });
		expect(onReviewEncoder).toHaveBeenCalledWith("libx264");

		expect(api.createExport.mock.calls[0]![0].body).toEqual({
			nleProjectId: null,
			nleTimelineId: null,
			name: "Spot 3.final",
		});
		// the original's upload reserves the space before the review versions are created
		expect(api.initUpload.mock.invocationCallOrder[0]).toBeLessThan(
			api.initProxyUploads.mock.invocationCallOrder[0]!,
		);
		expect(host.uploadFile.mock.calls.map((c) => c[0])).toEqual([
			"/tmp/postpin-a/1080p.mp4",
			"/tmp/postpin-a/720p.mp4",
			"/videos/Spot 3.final.mov",
		]);
		expect(api.completeProxies.mock.calls[0]![0]).toMatchObject({
			path: exportPath,
			body: {
				fileName: "Spot 3.final.mov",
				cutLevel: "medium",
				original: { width: 1920, height: 1080, rotation: 0, duration: 4, timing: probe.timing },
				proxies: [
					{ proxyId: "px1", uploadId: "pu1", hasAudio: true, hls },
					{ proxyId: "px2", uploadId: "pu2", hasAudio: true, hls },
				],
			},
		});
		expect(onReviewable).toHaveBeenCalledWith("exp-1");
		expect(api.completeProxies.mock.invocationCallOrder[0]).toBeLessThan(
			host.uploadFile.mock.invocationCallOrder[2]!,
		);

		const body = api.completeUpload.mock.calls[0]![0].body;
		expect(body).not.toHaveProperty("proxies");
		expect(body.uploadId).toBe("up-1");
		// a web upload's snapshot, timed by the probe
		expect(body.timelineSnapshot.metadata).toMatchObject({
			source: "web-upload",
			fileName: "Spot 3.final.mov",
			cutLevel: "medium",
		});
		expect(body.timelineSnapshot.startFrameIndex).toBe(10 * 60 * 60 * 25);
		expect(body.timelineSnapshot.durationFrameCount).toBe(100);
		expect(host.removeFile).toHaveBeenCalledWith("/tmp/postpin-a/1080p.mp4");
		expect(last()).toMatchObject({ exportId: "exp-1", uploadId: "up-1", reviewable: true });
	});

	it("leaves the review versions to the server when the organization wants that", async () => {
		config("server");
		await run();
		expect(onReviewEncoder).toHaveBeenCalledWith("server");
		expect(host.transcode).not.toHaveBeenCalled();
		expect(api.completeProxies).not.toHaveBeenCalled();
		expect(api.completeUpload).toHaveBeenCalledOnce();
		expect(onReviewable).not.toHaveBeenCalled();
	});

	it("stops before creating an export when the file isn't a video", async () => {
		host.probe.mockRejectedValue(new Error("The file has no video stream"));
		await expect(run()).rejects.toThrow("no video stream");
		expect(api.createExport).not.toHaveBeenCalled();
	});

	it("completes the original alone when the server can't use the review versions", async () => {
		api.completeProxies.mockResolvedValue({
			error: { message: "nope" },
			response: { status: 422 },
		});
		await run();
		expect(onReviewable).not.toHaveBeenCalled();
		expect(api.completeUpload).toHaveBeenCalledOnce();
		expect(last()).toMatchObject({ serverEncodes: true });
		expect(host.removeFile).toHaveBeenCalledTimes(2);
	});

	it("an encoding that fails leaves the review versions to the server", async () => {
		host.transcode.mockRejectedValue(new Error("ffmpeg crashed"));
		await run();
		expect(api.initProxyUploads).not.toHaveBeenCalled();
		expect(api.completeUpload).toHaveBeenCalledOnce();
		expect(last()).toMatchObject({ serverEncodes: true });
	});

	it("a lost connection stops the upload, to continue later", async () => {
		host.uploadFile.mockRejectedValueOnce(new Error("socket hang up"));
		await expect(run()).rejects.toThrow("socket hang up");
		expect(last()).toMatchObject({ exportId: "exp-1", uploadId: "up-1" });
		expect(last().serverEncodes).toBeUndefined();
		expect(api.abortUpload).not.toHaveBeenCalled();
		expect(onReviewEncoder).not.toHaveBeenCalled();
	});

	describe("continuing", () => {
		const proxies = [
			{
				path: "/tmp/postpin-a/1080p.mp4",
				hls,
				bytes: 10 * MiB,
				proxyId: "px1",
				uploadId: "pu1",
				parts: [{ partNumber: 1, etag: '"p1"' }],
			},
			{ path: "/tmp/postpin-a/720p.mp4", hls, bytes: 10 * MiB, proxyId: "px2", uploadId: "pu2" },
		];
		const started = (changes: Partial<FileUpload>): FileUpload => ({
			...fresh(),
			probe,
			exportId: "exp-1",
			uploadId: "up-1",
			hasAudio: true,
			...changes,
		});

		it.each([
			["h264_qsv", "h264_qsv"],
			[undefined, "local"],
		] as const)("reports the saved encoder on resume (%s)", async (encoder, expected) => {
			api.resumeUpload.mockResolvedValue({
				data: { partSize: 32 * MiB, uploaded: [], parts: [{ partNumber: 1, url: "c" }] },
				response: { status: 200 },
			});
			api.completeUpload.mockResolvedValue({ data: { transcodedBy: "plugin" } });
			await run(started({ reviewable: true, proxies: proxies.map((p) => ({ ...p, encoder })) }));
			expect(host.transcode).not.toHaveBeenCalled();
			expect(onReviewEncoder).toHaveBeenCalledWith(expected);
		});

		it("uploads only the review version that is missing, then completes them", async () => {
			api.resumeUpload.mockResolvedValue({
				data: { partSize: 32 * MiB, uploaded: [], parts: [{ partNumber: 1, url: "c" }] },
				response: { status: 200 },
			});
			await run(started({ proxies }));

			expect(api.createExport).not.toHaveBeenCalled();
			expect(api.initUpload).not.toHaveBeenCalled();
			expect(host.transcode).not.toHaveBeenCalled();
			expect(api.resumeUpload.mock.calls[0]![0].body).toEqual({ uploadId: "pu2", proxyId: "px2" });
			expect(host.uploadFile.mock.calls[0]![0]).toBe("/tmp/postpin-a/720p.mp4");
			expect(onReviewable).toHaveBeenCalledWith("exp-1");
		});

		it("the original with the parts S3 has and the ones still missing", async () => {
			api.resumeUpload.mockResolvedValue({
				data: {
					partSize: 32 * MiB,
					uploaded: [
						{ partNumber: 1, etag: '"a"' },
						{ partNumber: 3, etag: '"c"' },
					],
					parts: [
						{ partNumber: 2, url: "u2" },
						{ partNumber: 4, url: "u4" },
					],
				},
			});
			host.uploadFile.mockResolvedValue([
				{ partNumber: 4, etag: '"d"' },
				{ partNumber: 2, etag: '"b"' },
			]);
			const progress = vi.fn();
			await runFileUpload(started({ reviewable: true, proxies }), {
				host: host as unknown as HostBridge,
				client,
				save: () => {},
				onUploadProgress: progress,
			});

			expect(api.resumeUpload.mock.calls[0]![0].body).toEqual({ uploadId: "up-1" });
			expect(api.completeUpload.mock.calls[0]![0].body.parts).toEqual([
				{ partNumber: 1, etag: '"a"' },
				{ partNumber: 2, etag: '"b"' },
				{ partNumber: 3, etag: '"c"' },
				{ partNumber: 4, etag: '"d"' },
			]);
			// 100 MiB: parts 1 and 3 (64 MiB) are there, 2 and 4 (32 + 4 MiB) not
			expect(progress.mock.calls[0]![0]).toEqual({
				uploadedBytes: 64 * MiB,
				totalBytes: 100 * MiB,
			});
		});

		it("review versions whose files are gone are left to the server", async () => {
			host.getFileSize.mockImplementation(async (path: string) => {
				if (path.startsWith("/tmp/")) throw new Error("ENOENT");
				return 100 * MiB;
			});
			api.resumeUpload.mockResolvedValue({
				data: { partSize: 32 * MiB, uploaded: [], parts: [{ partNumber: 1, url: "o" }] },
			});
			await run(started({ proxies }));
			expect(api.completeProxies).not.toHaveBeenCalled();
			expect(last()).toMatchObject({ serverEncodes: true });
			expect(api.completeUpload).toHaveBeenCalledOnce();
		});

		it("stops when the file changed since", async () => {
			host.getFileSize.mockResolvedValue(99 * MiB);
			await expect(run(started({ proxies }))).rejects.toThrow("The file changed");
		});
	});
});

describe("cancelFileUpload", () => {
	const upload = (changes: Partial<FileUpload>): FileUpload => ({
		...fresh(),
		exportId: "exp-1",
		uploadId: "up-1",
		proxies: [{ path: "/tmp/postpin-a/1080p.mp4", hls, bytes: 1, proxyId: "px1", uploadId: "pu1" }],
		...changes,
	});
	const cancel = (u: FileUpload) =>
		cancelFileUpload(u, { host: host as unknown as HostBridge, client });

	it("drops the original's and the review versions' parts", async () => {
		await cancel(upload({}));
		expect(api.abortUpload.mock.calls[0]![0]).toMatchObject({
			path: exportPath,
			body: { uploadId: "up-1", proxies: [{ proxyId: "px1", uploadId: "pu1" }] },
		});
		expect(host.removeFile).toHaveBeenCalledWith("/tmp/postpin-a/1080p.mp4");
	});

	it("keeps the review versions of an export that can be reviewed", async () => {
		await cancel(upload({ reviewable: true }));
		expect(api.abortUpload.mock.calls[0]![0].body).toEqual({ uploadId: "up-1" });
	});

	it("has nothing to abort before the upload started", async () => {
		await cancel(fresh());
		expect(api.abortUpload).not.toHaveBeenCalled();
	});
});
