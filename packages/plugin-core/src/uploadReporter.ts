import { reportUploadProgress, type UploadProgressReport } from "@postpin-io/api-client-ts";
import type { Client } from "@postpin-io/api-client-ts/client";

/** How often the server hears from a running upload; the web app counts it as stalled after 60 s */
export const UPLOAD_REPORT_INTERVAL_MS = 2000;
/** The rate is measured over this long, so it doesn't jump with every part */
const RATE_WINDOW_MS = 20_000;

/**
 * Tells the server how far an upload is: the parts go straight to storage, so the web app knows
 * nothing about it otherwise. Sends every UPLOAD_REPORT_INTERVAL_MS, also when nothing moved (the
 * report is the heartbeat). Never throws and never makes the upload wait: a report that fails is
 * simply the next one's job, and a server without the endpoint (404) is not asked again.
 */
export interface UploadReporter {
	original(uploadedBytes: number, totalBytes: number): void;
	/** encoding the proxies here, 0 to 1 */
	encoding(fraction: number): void;
	proxies(uploadedBytes: number, totalBytes: number): void;
	/** no proxies from here (any more): the server encodes them */
	noProxies(): void;
	/**
	 * every file is up, complete-upload comes next: reports that at once. Not to be awaited before
	 * complete-upload, which must not wait for a report
	 */
	finishing(): Promise<void>;
	stop(): void;
}

export function uploadReporter(a: {
	client: Client;
	path: { projectId: string; timelineId: string; exportId: string };
	/** who uploads, e.g. "Premiere Pro" */
	source?: string;
	/** the original's size, known before its upload starts */
	originalBytes: number;
	/** whether the proxies are encoded here */
	encodesProxies: boolean;
	now?: () => number;
}): UploadReporter {
	const now = a.now ?? Date.now;
	// replaced, never changed in place: a report on its way holds the one before
	let report: UploadProgressReport = {
		...(a.source && { source: a.source }),
		original: { uploadedBytes: 0, totalBytes: a.originalBytes },
		...(a.encodesProxies && { proxies: { encoded: 0, uploadedBytes: 0, totalBytes: 0 } }),
	};
	const samples: { at: number; bytes: number }[] = [];
	let sending: Promise<void> | null = null;
	let stopped = false;

	const uploaded = () => report.original.uploadedBytes + (report.proxies?.uploadedBytes ?? 0);
	const sample = () => {
		const at = now();
		// a few per second are plenty: some hosts call back for every chunk
		const last = samples.at(-1);
		if (last && at - last.at < 250) return;
		samples.push({ at, bytes: uploaded() });
		while (samples.length > 2 && at - samples[1]!.at >= RATE_WINDOW_MS) samples.shift();
	};
	const bytesPerSecond = () => {
		const first = samples[0];
		const last = samples.at(-1);
		if (!first || !last || last.at - first.at < 1000) return undefined;
		return Math.max(0, ((last.bytes - first.bytes) * 1000) / (last.at - first.at));
	};

	const send = (): Promise<void> => {
		if (stopped) return Promise.resolve();
		// one at a time: a slow answer is skipped, not queued
		sending ??= (async () => {
			try {
				// also when nothing moved, so a stall brings the rate down
				sample();
				const rate = bytesPerSecond();
				const { response } = await reportUploadProgress({
					client: a.client,
					path: a.path,
					body: { ...report, ...(rate !== undefined && { bytesPerSecond: Math.round(rate) }) },
				});
				// an older server, or the export is gone
				if (response?.status === 404) stopped = true;
			} catch {
				// offline for a moment: the next report tries again
			} finally {
				sending = null;
			}
		})();
		return sending;
	};

	const timer = setInterval(() => void send(), UPLOAD_REPORT_INTERVAL_MS);
	void send();

	return {
		original(uploadedBytes, totalBytes) {
			report = { ...report, original: { uploadedBytes, totalBytes } };
			sample();
		},
		encoding(fraction) {
			if (report.proxies) report = { ...report, proxies: { ...report.proxies, encoded: fraction } };
		},
		proxies(uploadedBytes, totalBytes) {
			if (report.proxies)
				report = { ...report, proxies: { encoded: 1, uploadedBytes, totalBytes } };
			sample();
		},
		noProxies() {
			const { proxies: _, ...rest } = report;
			report = rest;
		},
		async finishing() {
			report = { ...report, finishing: true };
			// the report on its way may be the one before: this one has to arrive too
			await sending;
			await send();
		},
		stop() {
			stopped = true;
			clearInterval(timer);
		},
	};
}
