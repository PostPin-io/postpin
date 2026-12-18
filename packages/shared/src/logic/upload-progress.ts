import { formatByteSize } from "./bytes.ts";

/** Bytes of a file, so far and in all */
export interface UploadedBytes {
	uploadedBytes: number;
	totalBytes: number;
}

/**
 * What a plugin or PostPin Desktop reports about an upload it runs, every few seconds. The parts
 * go straight to storage, so without it the server only knows that the upload started. Each
 * report replaces the one before, and its time is the client's heartbeat.
 */
export interface UploadProgressReport {
	/** who uploads, e.g. "Premiere Pro" or "PostPin Desktop" */
	source?: string;
	/** the original file */
	original: UploadedBytes;
	/**
	 * Only when the client encodes the proxies itself. `encoded`: 0 to 1, the bytes count once
	 * they are encoded (0 until then).
	 */
	proxies?: UploadedBytes & { encoded: number };
	/** over every file, measured by the client over its last seconds */
	bytesPerSecond?: number;
	/** every file is up, complete-upload runs: the storage assembles them */
	finishing?: boolean;
}

/** What the client last reported about an unfinished upload, as the web app gets it */
export interface ClientUpload {
	report: UploadProgressReport;
	/** since the last report, by the server's clock: long enough, and the upload is stalled */
	silentForMs: number;
}

/** Without a report for this long, the upload counts as stalled rather than running */
export const UPLOAD_STALLED_AFTER_MS = 60_000;

const MAX_SOURCE_LENGTH = 64;

const count = (n: unknown) => (typeof n === "number" && Number.isFinite(n) && n > 0 ? n : 0);
const fraction = (n: unknown) => Math.min(count(n), 1);
const bytes = (b: Partial<UploadedBytes> | undefined): UploadedBytes => {
	const totalBytes = Math.round(count(b?.totalBytes));
	return { uploadedBytes: Math.min(Math.round(count(b?.uploadedBytes)), totalBytes), totalBytes };
};

/** Only the known fields, with numbers in range: a report is stored as it came */
export function sanitizeUploadProgress(report: UploadProgressReport): UploadProgressReport {
	const source =
		typeof report.source === "string" ? report.source.trim().slice(0, MAX_SOURCE_LENGTH) : "";
	const rate = count(report.bytesPerSecond);
	return {
		...(source && { source }),
		original: bytes(report.original),
		...(report.proxies && {
			proxies: { ...bytes(report.proxies), encoded: fraction(report.proxies.encoded) },
		}),
		...(rate > 0 && { bytesPerSecond: Math.round(rate) }),
		...(report.finishing === true && { finishing: true }),
	};
}

export interface UploadProgressView {
	/** what holds the upload up: "Uploading", "Encoding proxies", "Uploading proxies", "Finishing" */
	label: string;
	/** of what the label says, 0 to 100; null while finishing (no progress to show) */
	percent: number | null;
	/** "8.4 GB of 12 GB · 38 MB/s" */
	detail: string | null;
	/** no report for a while: the program may be busy, closed or offline */
	stalled: boolean;
}

const share = (b: UploadedBytes) => (b.totalBytes > 0 ? b.uploadedBytes / b.totalBytes : 0);
// down, so 100 only shows when it's done; the epsilon keeps 0.57 from becoming 56
const percentOf = (f: number) => Math.min(100, Math.floor(f * 100 + 1e-9));
const ofTotal = (b: UploadedBytes) =>
	`${formatByteSize(b.uploadedBytes)} of ${formatByteSize(b.totalBytes)}`;

/**
 * What the upload is at, for the list and the review. The original and the proxies upload at the
 * same time; the one further behind holds the review up, so that's the one shown.
 */
export function describeUploadProgress(
	report: UploadProgressReport,
	silentForMs: number,
): UploadProgressView {
	const stalled = silentForMs >= UPLOAD_STALLED_AFTER_MS;
	if (report.finishing) return { label: "Finishing", percent: null, detail: null, stalled };

	const rate =
		!stalled && report.bytesPerSecond ? `${formatByteSize(report.bytesPerSecond)}/s` : null;
	const withRate = (text: string) => (rate ? `${text} · ${rate}` : text);
	const original = share(report.original);
	const { proxies } = report;
	// encoding and uploading the proxies as one chain, half each
	const proxyChain = proxies ? (proxies.encoded + share(proxies)) / 2 : 1;

	if (!proxies || original <= proxyChain) {
		return {
			label: "Uploading",
			percent: percentOf(original),
			detail: report.original.totalBytes > 0 ? withRate(ofTotal(report.original)) : null,
			stalled,
		};
	}
	if (proxies.encoded < 1) {
		return {
			label: "Encoding proxies",
			percent: percentOf(proxies.encoded),
			detail: null,
			stalled,
		};
	}
	return {
		label: "Uploading proxies",
		percent: percentOf(share(proxies)),
		detail: proxies.totalBytes > 0 ? withRate(ofTotal(proxies)) : null,
		stalled,
	};
}
