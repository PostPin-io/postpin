import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ reportUploadProgress: vi.fn() }));
vi.mock("@postpin-io/api-client-ts", () => api);

import type { Client } from "@postpin-io/api-client-ts/client";
import { UPLOAD_REPORT_INTERVAL_MS, uploadReporter } from "../src/uploadReporter.ts";

const client = {} as Client;
const path = { projectId: "p1", timelineId: "t1", exportId: "exp-1" };
const MB = 1e6;

const sent = () => api.reportUploadProgress.mock.calls.map(([call]) => call.body);
const reporter = (encodesProxies = false) =>
	uploadReporter({
		client,
		path,
		source: "Premiere Pro",
		originalBytes: 100 * MB,
		encodesProxies,
		now: Date.now,
	});

beforeEach(() => {
	vi.useFakeTimers();
	api.reportUploadProgress.mockReset();
	api.reportUploadProgress.mockResolvedValue({ response: { status: 204 } });
});
afterEach(() => {
	vi.useRealTimers();
});

describe("uploadReporter", () => {
	it("reports at once and then every interval, also when nothing moved", async () => {
		const r = reporter();
		r.original(0, 100 * MB);
		await vi.advanceTimersByTimeAsync(0);
		expect(api.reportUploadProgress).toHaveBeenCalledTimes(1);
		expect(api.reportUploadProgress.mock.calls[0]![0]).toMatchObject({ client, path });

		await vi.advanceTimersByTimeAsync(UPLOAD_REPORT_INTERVAL_MS * 3);
		expect(api.reportUploadProgress).toHaveBeenCalledTimes(4);
		expect(sent().at(-1)).toEqual({
			source: "Premiere Pro",
			original: { uploadedBytes: 0, totalBytes: 100 * MB },
			bytesPerSecond: 0,
		});
		r.stop();
	});

	it("measures the rate over the last seconds, and brings it down when nothing moves", async () => {
		const r = reporter();
		for (let s = 0; s <= 10; s++) {
			r.original(s * 5 * MB, 100 * MB);
			await vi.advanceTimersByTimeAsync(1000);
		}
		// the report at 10 s went out just before the last bytes came
		const rate = sent().at(-1)!.bytesPerSecond;
		expect(rate).toBeGreaterThanOrEqual(4.5 * MB);
		expect(rate).toBeLessThanOrEqual(5 * MB);

		await vi.advanceTimersByTimeAsync(30_000);
		expect(sent().at(-1)).toMatchObject({
			original: { uploadedBytes: 50 * MB, totalBytes: 100 * MB },
			bytesPerSecond: 0,
		});
		r.stop();
	});

	it("reports the proxies' encoding, then their bytes, and drops them when the server encodes", async () => {
		const r = reporter(true);
		r.encoding(0.4);
		await vi.advanceTimersByTimeAsync(UPLOAD_REPORT_INTERVAL_MS);
		expect(sent().at(-1)?.proxies).toEqual({ encoded: 0.4, uploadedBytes: 0, totalBytes: 0 });

		r.proxies(2 * MB, 8 * MB);
		await vi.advanceTimersByTimeAsync(UPLOAD_REPORT_INTERVAL_MS);
		expect(sent().at(-1)?.proxies).toEqual({
			encoded: 1,
			uploadedBytes: 2 * MB,
			totalBytes: 8 * MB,
		});

		r.noProxies();
		await vi.advanceTimersByTimeAsync(UPLOAD_REPORT_INTERVAL_MS);
		expect(sent().at(-1)).not.toHaveProperty("proxies");
		r.stop();
	});

	it("sends one report at a time: a slow answer is skipped, not queued", async () => {
		let answer: (value: unknown) => void = () => {};
		api.reportUploadProgress.mockReturnValue(new Promise((resolve) => (answer = resolve)));
		const r = reporter();
		await vi.advanceTimersByTimeAsync(UPLOAD_REPORT_INTERVAL_MS * 5);
		expect(api.reportUploadProgress).toHaveBeenCalledTimes(1);

		answer({ response: { status: 204 } });
		await vi.advanceTimersByTimeAsync(UPLOAD_REPORT_INTERVAL_MS);
		expect(api.reportUploadProgress).toHaveBeenCalledTimes(2);
		r.stop();
	});

	it("reports finishing at once, after the report on its way", async () => {
		const r = reporter();
		r.original(100 * MB, 100 * MB);
		await r.finishing();
		expect(sent().at(-1)).toMatchObject({ finishing: true });
		r.stop();
	});

	it("keeps going when a report fails, and never throws", async () => {
		api.reportUploadProgress.mockRejectedValueOnce(new Error("offline"));
		const r = reporter();
		await vi.advanceTimersByTimeAsync(UPLOAD_REPORT_INTERVAL_MS);
		expect(api.reportUploadProgress).toHaveBeenCalledTimes(2);
		r.stop();
	});

	it("stops asking a server without the endpoint", async () => {
		api.reportUploadProgress.mockResolvedValue({ response: { status: 404 } });
		const r = reporter();
		await vi.advanceTimersByTimeAsync(UPLOAD_REPORT_INTERVAL_MS * 5);
		await r.finishing();
		expect(api.reportUploadProgress).toHaveBeenCalledTimes(1);
		r.stop();
	});

	it("sends nothing after stop", async () => {
		const r = reporter();
		await vi.advanceTimersByTimeAsync(0);
		r.stop();
		await vi.advanceTimersByTimeAsync(UPLOAD_REPORT_INTERVAL_MS * 5);
		await r.finishing();
		expect(api.reportUploadProgress).toHaveBeenCalledTimes(1);
	});
});
