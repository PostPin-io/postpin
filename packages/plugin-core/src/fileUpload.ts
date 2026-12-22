import {
	abortUpload,
	completeProxies,
	completeUpload,
	createExport,
	getConfig,
	initProxyUploads,
	initUpload,
	resumeUpload,
} from "@postpin-io/api-client-ts";
import type { Client } from "@postpin-io/api-client-ts/client";
import { displaySize, renditionQuality, selectRenditions } from "@postpin-io/shared/media/hls";
import { applyProbe, webUploadSnapshot, type CutLevel } from "@postpin-io/shared/logic/web-upload";

import type {
	EncodedProxy,
	HostBridge,
	ProbedMedia,
	UploadedPart,
	UploadPartUrl,
	UploadProgress,
} from "./bridge";
import { errorMessage } from "./errors";
import { uploadReporter, type UploadReporter } from "./uploadReporter";

/**
 * A video file uploaded from this machine (PostPin Desktop), without an editing program's
 * timeline. Saved after every step, so an upload interrupted by a crash or a restart continues
 * where it stopped: the review versions and the original each resume by the parts S3 has.
 */
export interface FileUpload {
	id: string;
	filePath: string;
	fileName: string;
	fileSize: number;
	projectId: string;
	timelineId: string;
	cutLevel: CutLevel;
	/** what ffprobe found; null when the host can't probe, then the server probes */
	probe?: ProbedMedia | null;
	exportId?: string;
	/** the original's multipart upload */
	uploadId?: string;
	/** encoded here, uploaded before the original; `parts` once a proxy is fully uploaded */
	proxies?: (EncodedProxy & { proxyId: string; uploadId: string; parts?: UploadedPart[] })[];
	hasAudio?: boolean;
	/** complete-proxies ran: the export can be reviewed while the original uploads */
	reviewable?: boolean;
	/** no review versions from here: the server encodes them from the original */
	serverEncodes?: boolean;
}

export interface FileUploadOptions {
	host: HostBridge;
	client: Client;
	/** called after every step with the state to save */
	save: (upload: FileUpload) => void;
	onStep?: (message: string) => void;
	/** encoding the review versions, 0 to 1 */
	onTranscodeProgress?: (fraction: number) => void;
	/** Which review versions the server accepted, once the upload is complete. */
	onReviewEncoder?: (encoder: string) => void;
	/** over the review versions and the original */
	onUploadProgress?: (progress: UploadProgress) => void;
	/** the export can be reviewed, the original still uploads */
	onReviewable?: (exportId: string) => void;
}

export function newFileUpload(a: {
	filePath: string;
	fileSize: number;
	projectId: string;
	timelineId: string;
	cutLevel: CutLevel;
}): FileUpload {
	return {
		// randomUUID needs a secure context, which a host's page may not be
		id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`,
		fileName: a.filePath.split(/[\\/]/).pop() || a.filePath,
		...a,
	};
}

/** The export's name: the file's, without the extension */
export const exportNameOf = (fileName: string) =>
	(fileName.replace(/\.[^.]+$/, "") || fileName).slice(0, 100);

/** Until the probe's rate replaces it, like a web upload's */
const PLACEHOLDER_TIMING = {
	frameRate: { fpsNumerator: 25, fpsDenominator: 1, dropFrame: false },
	startFrameIndex: 0,
	durationFrameCount: 0,
};

/** One clip for the whole file, timed by the probe; the server refines it and finds the cuts */
function snapshotOf(upload: FileUpload & { exportId: string }) {
	const snapshot = webUploadSnapshot({
		id: upload.exportId,
		name: exportNameOf(upload.fileName),
		fileName: upload.fileName,
		timing: PLACEHOLDER_TIMING,
		userSet: [],
		cutLevel: upload.cutLevel,
	});
	return upload.probe ? applyProbe(snapshot, upload.probe.timing) : snapshot;
}

type Target = { partSize: number; parts: UploadPartUrl[]; uploaded: UploadedPart[] };

/** Bytes of the parts S3 has already: all but the ones `parts` still asks for */
function uploadedBytes(bytes: number, target: Pick<Target, "partSize" | "parts">) {
	const missing = target.parts.reduce(
		(sum, { partNumber }) =>
			sum + Math.max(0, Math.min(target.partSize, bytes - (partNumber - 1) * target.partSize)),
		0,
	);
	return bytes - missing;
}

/**
 * Uploads the file, or continues an upload saved before. With the organization's say-so and an
 * ffmpeg here, the review versions are encoded and uploaded first: the export can be reviewed
 * while the original still uploads. Anything that goes wrong with them leaves them to the server.
 * Throws when the upload stops; the saved state continues it.
 */
export async function runFileUpload(
	start: FileUpload,
	{
		host,
		client,
		save,
		onStep = () => {},
		onTranscodeProgress = () => {},
		onReviewEncoder,
		onUploadProgress = () => {},
		onReviewable = () => {},
	}: FileUploadOptions,
): Promise<{ exportId: string }> {
	let upload = start;
	const update = (changes: Partial<FileUpload>) => {
		upload = { ...upload, ...changes };
		save(upload);
	};

	// the config first: a server with another API version answers 426 before a long encode
	const { data: config } = await getConfig({
		client,
		query: { project: upload.projectId },
		throwOnError: true,
	});

	if (upload.probe === undefined) {
		onStep("Reading the file...");
		// a file ffprobe can't read isn't a video: stop before there is an export
		update({ probe: host.probe ? await host.probe(upload.filePath) : null });
	}
	const fileSize = await host.getFileSize(upload.filePath);
	if (fileSize !== upload.fileSize) throw new Error("The file changed since the upload started");

	if (!upload.exportId) {
		onStep("Creating the export...");
		const { data } = await createExport({
			client,
			path: { projectId: upload.projectId, timelineId: upload.timelineId },
			body: { nleProjectId: null, nleTimelineId: null, name: exportNameOf(upload.fileName) },
			throwOnError: true,
		});
		update({ exportId: data.id });
	}
	const exportId = upload.exportId!;
	const path = { projectId: upload.projectId, timelineId: upload.timelineId, exportId };

	// the original's upload first: it reserves the space for the review versions too
	let originalTarget: Target | null = null;
	if (!upload.uploadId) {
		const { data } = await initUpload({ client, path, body: { fileSize }, throwOnError: true });
		update({ uploadId: data.uploadId });
		originalTarget = { partSize: data.partSize, parts: data.parts, uploaded: [] };
	}

	// the web app sees the upload through these reports; the parts go straight to storage
	let reporter: UploadReporter | null = null;
	// one progress over every file known so far
	const progress = new Map<string, { uploaded: number; total: number }>();
	const report = (key: string, uploaded: number, total: number) => {
		progress.set(key, { uploaded, total });
		let uploadedBytes = 0;
		let totalBytes = 0;
		for (const file of progress.values()) {
			uploadedBytes += file.uploaded;
			totalBytes += file.total;
		}
		onUploadProgress({ uploadedBytes, totalBytes });
		if (key === "original") reporter?.original(uploaded, total);
		else {
			const proxyBytes = (upload.proxies ?? []).reduce((sum, p) => sum + p.bytes, 0);
			reporter?.proxies(uploadedBytes - (progress.get("original")?.uploaded ?? 0), proxyBytes);
		}
	};
	/** uploads what S3 doesn't have yet; `uploaded` counts as done */
	const uploadParts = async (key: string, filePath: string, bytes: number, target: Target) => {
		const done = uploadedBytes(bytes, target);
		report(key, done, bytes);
		const parts = await host.uploadFile(filePath, target.partSize, target.parts, (p) =>
			report(key, done + p.uploadedBytes, bytes),
		);
		report(key, bytes, bytes);
		return [...target.uploaded, ...parts].sort((a, b) => a.partNumber - b.partNumber);
	};
	const resumeOriginal = async (): Promise<Target> => {
		const { data } = await resumeUpload({
			client,
			path,
			body: { uploadId: upload.uploadId! },
			throwOnError: true,
		});
		return data;
	};

	const removeProxies = () =>
		Promise.all(
			(upload.proxies ?? []).map((proxy) => host.removeFile?.(proxy.path).catch(() => {})),
		);
	const toServer = (message: string) => {
		onStep(`${message}, PostPin encodes the review versions instead`);
		update({ serverEncodes: true });
		reporter?.noProxies();
	};

	// the part URLs of the review versions created in this run, by index; a later run asks again
	const freshProxyTargets = new Map<number, Target>();
	/**
	 * Uploads the review versions and starts the review on them. A broken connection stops the
	 * upload like the original's would, to continue later; review versions that can't be continued
	 * are left to the server, whose complete-upload drops what was uploaded of them.
	 */
	const uploadProxies = async () => {
		const proxies = upload.proxies!;
		onStep(`Uploading ${proxies.length} review versions...`);
		for (const [i, proxy] of proxies.entries()) {
			if (proxy.parts) {
				report(`proxy-${i}`, proxy.bytes, proxy.bytes);
				continue;
			}
			// an earlier run's files may be gone (a restart may clear the temporary folder)
			const size = await host.getFileSize(proxy.path).catch(() => null);
			if (size !== proxy.bytes) {
				toServer("The encoded review versions are gone");
				return;
			}
			let target = freshProxyTargets.get(i);
			if (!target) {
				const resumed = await resumeUpload({
					client,
					path,
					body: { uploadId: proxy.uploadId, proxyId: proxy.proxyId },
				});
				if (resumed.response && resumed.response.status >= 400 && resumed.response.status < 500) {
					toServer(`The review versions can't be continued (${errorMessage(resumed.error)})`);
					return;
				}
				if (!resumed.data) throw resumed.error ?? new Error("Continuing the upload failed");
				target = resumed.data;
			}
			const parts = await uploadParts(`proxy-${i}`, proxy.path, proxy.bytes, target);
			update({
				proxies: upload.proxies!.map((p, j) => (j === i ? { ...p, parts } : p)),
			});
		}

		const { error, response } = await completeProxies({
			client,
			path,
			body: {
				proxies: upload.proxies!.map((p) => ({
					proxyId: p.proxyId,
					uploadId: p.uploadId,
					parts: p.parts!,
					hls: p.hls,
					hasAudio: upload.hasAudio ?? false,
				})),
				fileName: upload.fileName,
				original: {
					width: upload.probe!.width,
					height: upload.probe!.height,
					rotation: Math.round(upload.probe!.rotation ?? 0),
					duration: upload.probe!.duration,
					timing: upload.probe!.timing,
				},
				cutLevel: upload.cutLevel,
			},
		});
		if (response?.status === 422) {
			toServer("PostPin couldn't use the review versions");
			return;
		}
		// 409: an earlier try went through, though its answer got lost
		if (error && response?.status !== 409) throw error;
		update({ reviewable: true });
		await removeProxies();
		onReviewable(exportId);
	};

	const wantsProxies =
		!upload.reviewable &&
		!upload.serverEncodes &&
		config.transcode.mode === "plugin" &&
		!!upload.probe &&
		!!host.transcode;
	reporter = uploadReporter({
		client,
		path,
		source: "PostPin Desktop",
		originalBytes: fileSize,
		encodesProxies: wantsProxies,
	});
	try {
		if (wantsProxies) {
			if (!upload.proxies) {
				let encoded: EncodedProxy[] = [];
				try {
					const probe = upload.probe!;
					const selected = selectRenditions(displaySize(probe), config.transcode.renditions);
					onStep(
						`Encoding review versions (${selected.map((r) => `${renditionQuality(r)}p`).join(", ")})...`,
					);
					encoded = await host.transcode!(upload.filePath, selected, probe.hasAudio, (fraction) => {
						reporter?.encoding(fraction);
						onTranscodeProgress(fraction);
					});
					if (encoded.length !== selected.length) {
						throw new Error(`expected ${selected.length} review versions, got ${encoded.length}`);
					}
					const { data } = await initProxyUploads({
						client,
						path,
						body: {
							proxies: encoded.map((proxy, i) => ({ ...selected[i]!, fileSize: proxy.bytes })),
						},
						throwOnError: true,
					});
					update({
						hasAudio: probe.hasAudio,
						proxies: encoded.map((proxy, i) => ({
							...proxy,
							proxyId: data.proxies[i]!.proxyId,
							uploadId: data.proxies[i]!.uploadId,
						})),
					});
					// the fresh URLs, so the first run doesn't need to ask again
					for (const [i, target] of data.proxies.entries()) {
						freshProxyTargets.set(i, { ...target, uploaded: [] });
					}
				} catch (err) {
					await Promise.all(encoded.map((p) => host.removeFile?.(p.path).catch(() => {})));
					toServer(`Encoding failed (${errorMessage(err)})`);
				}
			}
			if (!upload.serverEncodes) await uploadProxies();
		}

		if (!originalTarget) originalTarget = await resumeOriginal();
		onStep(`Uploading the original (${(fileSize / 1024 / 1024).toFixed(0)} MB)...`);
		const parts = await uploadParts("original", upload.filePath, fileSize, originalTarget);

		onStep("Upload complete. Starting processing...");
		void reporter.finishing();
		const { data: completed } = await completeUpload({
			client,
			path,
			body: {
				uploadId: upload.uploadId!,
				parts,
				timelineSnapshot: snapshotOf({ ...upload, exportId }),
			},
			throwOnError: true,
		});
		onReviewEncoder?.(
			!upload.reviewable || completed?.transcodedBy === "server"
				? "server"
				: (upload.proxies?.[0]?.encoder ?? "local"),
		);
		await removeProxies();
		return { exportId };
	} finally {
		reporter.stop();
	}
}

/**
 * Stops an upload for good: S3 drops its parts. Once the export can be reviewed, its review
 * versions stay; without them, the export stays without media.
 */
export async function cancelFileUpload(
	upload: FileUpload,
	{ host, client }: Pick<FileUploadOptions, "host" | "client">,
) {
	if (upload.exportId && upload.uploadId) {
		const pending = upload.reviewable ? [] : (upload.proxies ?? []);
		await abortUpload({
			client,
			path: {
				projectId: upload.projectId,
				timelineId: upload.timelineId,
				exportId: upload.exportId,
			},
			body: {
				uploadId: upload.uploadId,
				...(pending.length > 0 && {
					proxies: pending.map(({ proxyId, uploadId }) => ({ proxyId, uploadId })),
				}),
			},
		}).catch(() => {});
	}
	await Promise.all(
		(upload.proxies ?? []).map((proxy) => host.removeFile?.(proxy.path).catch(() => {})),
	);
}
