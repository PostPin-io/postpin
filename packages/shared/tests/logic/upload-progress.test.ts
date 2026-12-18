import { describe, expect, it } from "vitest";
import {
	UPLOAD_STALLED_AFTER_MS,
	describeUploadProgress,
	sanitizeUploadProgress,
	type UploadProgressReport,
} from "../../src/logic/upload-progress.ts";

const GB = 1e9;
const original = (uploaded: number, total = 12 * GB) => ({
	uploadedBytes: uploaded,
	totalBytes: total,
});

describe("sanitizeUploadProgress", () => {
	it("keeps a valid report", () => {
		const report: UploadProgressReport = {
			source: "Premiere Pro",
			original: original(4 * GB),
			proxies: { encoded: 0.5, uploadedBytes: 0, totalBytes: 0 },
			bytesPerSecond: 38e6,
		};
		expect(sanitizeUploadProgress(report)).toEqual(report);
	});

	it("clamps numbers out of range", () => {
		const report = sanitizeUploadProgress({
			original: { uploadedBytes: 20 * GB, totalBytes: 12 * GB },
			proxies: { encoded: 3, uploadedBytes: -5, totalBytes: Number.NaN },
			bytesPerSecond: Number.POSITIVE_INFINITY,
		});
		expect(report).toEqual({
			original: original(12 * GB),
			proxies: { encoded: 1, uploadedBytes: 0, totalBytes: 0 },
		});
	});

	it("drops unknown fields and trims the source", () => {
		const report = sanitizeUploadProgress({
			source: `  ${"x".repeat(100)}  `,
			original: original(0),
			finishing: true,
			extra: "nope",
		} as UploadProgressReport);
		expect(report).toEqual({ source: "x".repeat(64), original: original(0), finishing: true });
	});
});

describe("describeUploadProgress", () => {
	it("shows the original's upload with its rate", () => {
		expect(
			describeUploadProgress({ original: original(8.4 * GB), bytesPerSecond: 38e6 }, 1000),
		).toEqual({
			label: "Uploading",
			percent: 70,
			detail: "8.4 GB of 12 GB · 38 MB/s",
			stalled: false,
		});
	});

	it("shows the proxies' encoding once the original is ahead of them", () => {
		const view = describeUploadProgress(
			{
				original: original(12 * GB),
				proxies: { encoded: 0.57, uploadedBytes: 0, totalBytes: 0 },
			},
			1000,
		);
		expect(view).toMatchObject({ label: "Encoding proxies", percent: 57, detail: null });
	});

	it("shows the original while it is further behind than the proxies", () => {
		const view = describeUploadProgress(
			{
				original: original(1 * GB),
				proxies: { encoded: 0.6, uploadedBytes: 0, totalBytes: 0 },
			},
			1000,
		);
		expect(view).toMatchObject({ label: "Uploading", percent: 8 });
	});

	it("shows the proxies' upload after their encoding", () => {
		const view = describeUploadProgress(
			{
				original: original(12 * GB),
				proxies: { encoded: 1, uploadedBytes: 250e6, totalBytes: 1 * GB },
			},
			1000,
		);
		expect(view).toMatchObject({
			label: "Uploading proxies",
			percent: 25,
			detail: "250 MB of 1 GB",
		});
	});

	it("has no percentage while the files are assembled", () => {
		expect(
			describeUploadProgress({ original: original(12 * GB), finishing: true }, 1000),
		).toMatchObject({ label: "Finishing", percent: null });
	});

	it("is stalled without a report for a while, and drops the rate then", () => {
		const view = describeUploadProgress(
			{ original: original(6 * GB), bytesPerSecond: 38e6 },
			UPLOAD_STALLED_AFTER_MS,
		);
		expect(view).toMatchObject({ stalled: true, detail: "6 GB of 12 GB" });
	});

	it("never shows more than 100 %", () => {
		expect(describeUploadProgress({ original: original(13 * GB) }, 0).percent).toBe(100);
	});
});
