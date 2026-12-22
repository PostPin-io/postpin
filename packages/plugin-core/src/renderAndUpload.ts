import {
	abortUpload,
	completeUpload,
	createExport,
	getConfig,
	initProxyUploads,
	initUpload,
	type TimelineSnapshot,
} from "@postpin-io/api-client-ts";
import type { Client } from "@postpin-io/api-client-ts/client";
import {
	displaySize,
	renditionQuality,
	selectRenditions,
	type Rendition,
} from "@postpin-io/shared/media/hls";

import type {
	DiskRenderOptions,
	EncodedProxy,
	FrameRange,
	HostBridge,
	NleBridge,
	RenderProgress,
	UploadedPart,
	UploadProgress,
} from "./bridge";
import { errorMessage } from "./errors";
import { expectOpenTimeline, type ExpectedTimeline } from "./openTimeline";
import { trimSnapshot } from "./renderRange";
import { uploadReporter } from "./uploadReporter";

export interface RenderAndUploadOptions {
	nle: NleBridge;
	host: HostBridge;
	client: Client;
	projectId: string;
	timelineId: string;
	/** the new export's name; left out, the server names it */
	exportName?: string;
	/** the program, e.g. "Premiere Pro": the web app shows who uploads */
	source?: string;
	/**
	 * renders only this part of the timeline, the disk render too (Capabilities.rendersRange);
	 * left out the whole timeline
	 */
	range?: FrameRange;
	/**
	 * the program's timeline the destination was chosen for: another one open stops it before the
	 * render, see openTimeline.ts
	 */
	expectedNleTimeline?: ExpectedTimeline;
	// human readable progress, one line per step
	onStep?: (message: string) => void;
	onRenderProgress?: (progress: RenderProgress) => void;
	/** encoding the review versions, 0 to 1 */
	onTranscodeProgress?: (fraction: number) => void;
	/** Which review versions the server accepted, once the upload is complete. */
	onReviewEncoder?: (encoder: string) => void;
	/**
	 * over all files: the render and, once encoded, the review versions. The total grows when they
	 * join, the render starts uploading while they are still encoded.
	 */
	onUploadProgress?: (progress: UploadProgress) => void;
	/** renders a second file into a folder, after the preview and while it uploads */
	diskRender?: DiskRenderOptions;
	onDiskRenderProgress?: (progress: RenderProgress) => void;
}

/** How the disk render ended: it never fails the upload, so its error comes back as a value */
export type DiskRenderResult = { path: string } | { error: string };

function formatMegabytes(bytes: number) {
	return `${(bytes / 1024 / 1024).toFixed(0)} MB`;
}

interface Encoded {
	proxies: (EncodedProxy & { rendition: Rendition })[];
	hasAudio: boolean;
}

/**
 * Encodes the review proxies on this machine when the server wants that and the host can.
 * Returns null otherwise or when encoding fails: then the server encodes them.
 */
async function encodeProxies(
	host: HostBridge,
	renderedPath: string,
	renditions: Rendition[],
	onStep: (message: string) => void,
	onProgress: (fraction: number) => void,
): Promise<Encoded | null> {
	if (!host.probe || !host.transcode) return null;
	try {
		const probe = await host.probe(renderedPath);
		const selected = selectRenditions(displaySize(probe), renditions);
		onStep(
			`Encoding review versions (${selected.map((r) => `${renditionQuality(r)}p`).join(", ")})...`,
		);
		const results = await host.transcode(renderedPath, selected, probe.hasAudio, onProgress);
		if (results.length !== selected.length) {
			throw new Error(`expected ${selected.length} review versions, got ${results.length}`);
		}
		return {
			proxies: results.map((result, i) => ({ ...result, rendition: selected[i]! })),
			hasAudio: probe.hasAudio,
		};
	} catch (err) {
		onStep(`Encoding failed, PostPin encodes the review versions instead: ${errorMessage(err)}`);
		return null;
	}
}

// Renders the current timeline in the NLE, creates an export and uploads the render with a snapshot
// of the timeline. Meanwhile it encodes the review versions if the server wants that, and uploads
// them next to the render. Returns the export's id.
export async function renderAndUpload({
	nle,
	host,
	client,
	projectId,
	timelineId,
	exportName,
	source,
	range,
	expectedNleTimeline,
	onStep = () => {},
	onRenderProgress = () => {},
	onTranscodeProgress = () => {},
	onReviewEncoder,
	onUploadProgress = () => {},
	diskRender: diskRenderOptions,
	onDiskRenderProgress = () => {},
}: RenderAndUploadOptions): Promise<{
	exportId: string;
	/** set with `diskRender`; resolves once the disk render is done, which can be after the upload */
	diskRender?: Promise<DiskRenderResult>;
}> {
	// the config first: a server with another API version answers 426 before a long render
	const [nleProjectId, nleTimelineInfo, { data: config }] = await Promise.all([
		nle.getProjectId(),
		nle.getTimelineInfo(),
		// with the project: its organization may have the server encode the review versions
		getConfig({ client, query: { project: projectId }, throwOnError: true }),
	]);

	if (!nleTimelineInfo) {
		throw new Error("No timeline found");
	}
	expectOpenTimeline(nleTimelineInfo, expectedNleTimeline, source ?? "the program");

	onStep("Rendering preview...");
	const fullSnapshot = await nle.buildTimelineSnapshot();
	if (!fullSnapshot) {
		throw new Error("Failed to build timeline snapshot");
	}
	// the export starts at the range's first frame, so its markers stay on the timeline's frames
	const timelineSnapshot = range ? trimSnapshot(fullSnapshot, range) : fullSnapshot;
	const renderedPath = range
		? await nle.renderPreview(onRenderProgress, range)
		: await nle.renderPreview(onRenderProgress);

	// The NLE renders one file at a time, so the disk render waits for the preview. It runs while
	// the preview uploads.
	const diskRender: Promise<DiskRenderResult> | null = diskRenderOptions
		? nle
				.renderToDisk(
					range ? { ...diskRenderOptions, range } : diskRenderOptions,
					onDiskRenderProgress,
				)
				.then(
					(path) => ({ path }),
					(err: unknown) => ({ error: errorMessage(err) }),
				)
		: null;

	try {
		onStep("Render complete. Creating export...");
		const { data: createdExport } = await createExport({
			client,
			path: { projectId, timelineId },
			body: {
				nleProjectId,
				nleTimelineId: nleTimelineInfo.id,
				...(exportName?.trim() && { name: exportName.trim() }),
			},
			throwOnError: true,
		});
		const exportId = createdExport.id;
		const path = { projectId, timelineId, exportId };

		onStep(`Export created with ID: ${exportId}. Initializing upload...`);
		const fileSize = await host.getFileSize(renderedPath);
		const { data: upload } = await initUpload({
			client,
			path,
			body: { fileSize },
			throwOnError: true,
		});

		// the web app sees the upload through these reports; the parts go straight to storage
		const encodesProxies = config.transcode.mode === "plugin" && !!host.probe && !!host.transcode;
		const reporter = uploadReporter({
			client,
			path,
			source,
			originalBytes: fileSize,
			encodesProxies,
		});
		let proxyBytes = 0;

		// one progress over every file known so far
		const progress = new Map<string, { uploaded: number; total: number }>();
		const uploadOne = (
			key: string,
			filePath: string,
			bytes: number,
			target: { partSize: number; parts: typeof upload.parts },
		): Promise<UploadedPart[]> => {
			const report = (uploaded: number) => {
				progress.set(key, { uploaded, total: bytes });
				let uploadedBytes = 0;
				let totalBytes = 0;
				for (const file of progress.values()) {
					uploadedBytes += file.uploaded;
					totalBytes += file.total;
				}
				onUploadProgress({ uploadedBytes, totalBytes });
				if (key === "render") reporter.original(uploaded, bytes);
				else reporter.proxies(uploadedBytes - (progress.get("render")?.uploaded ?? 0), proxyBytes);
			};
			progress.set(key, { uploaded: 0, total: bytes });
			return host.uploadFile(filePath, target.partSize, target.parts, (p) =>
				report(p.uploadedBytes),
			);
		};

		let encoded: Encoded | null = null;
		let proxyTargets: { proxyId: string; uploadId: string }[] = [];
		// set when the render's upload failed: the review versions stop where they are
		let aborted = false;

		/**
		 * Encodes the review versions while the render uploads, then uploads them next to it. Never
		 * throws: anything that fails leaves them out and the server encodes instead.
		 */
		const uploadReviewVersions = async () => {
			if (config.transcode.mode !== "plugin") return null;
			encoded = await encodeProxies(
				host,
				renderedPath,
				config.transcode.renditions,
				onStep,
				(fraction) => {
					reporter.encoding(fraction);
					onTranscodeProgress(fraction);
				},
			);
			if (!encoded) reporter.noProxies();
			if (!encoded || aborted) return null;
			const { proxies, hasAudio } = encoded;
			proxyBytes = proxies.reduce((sum, proxy) => sum + proxy.bytes, 0);
			reporter.proxies(0, proxyBytes);
			try {
				const { data } = await initProxyUploads({
					client,
					path,
					body: {
						proxies: proxies.map(({ rendition, bytes }) => ({ ...rendition, fileSize: bytes })),
					},
					throwOnError: true,
				});
				proxyTargets = data.proxies;
				onStep(`Uploading ${proxies.length} review versions...`);
				const uploaded = [];
				for (const [i, target] of data.proxies.entries()) {
					if (aborted) return null;
					const parts = await uploadOne(`proxy-${i}`, proxies[i]!.path, proxies[i]!.bytes, target);
					uploaded.push({
						proxyId: target.proxyId,
						uploadId: target.uploadId,
						parts,
						hls: proxies[i]!.hls,
						hasAudio,
					});
				}
				return { uploaded, encoder: proxies[0]?.encoder };
			} catch (err) {
				reporter.noProxies();
				// complete-upload without them drops what was uploaded of them already
				onStep(
					`Uploading the review versions failed, PostPin encodes them instead: ${errorMessage(err)}`,
				);
				return null;
			}
		};
		const removeReviewVersions = () =>
			Promise.all(
				(encoded?.proxies ?? []).map((proxy) => host.removeFile?.(proxy.path).catch(() => {})),
			);

		const reviewVersions = uploadReviewVersions();
		try {
			onStep(`Uploading ${formatMegabytes(fileSize)} in ${upload.parts.length} parts...`);
			const [parts, uploadedProxies] = await Promise.all([
				uploadOne("render", renderedPath, fileSize, upload),
				reviewVersions,
			]);

			onStep("Upload complete. Starting processing...");
			void reporter.finishing();
			const { data: completed } = await completeUpload({
				client,
				path,
				body: {
					uploadId: upload.uploadId,
					parts,
					timelineSnapshot,
					...(uploadedProxies && { proxies: uploadedProxies.uploaded }),
				},
				throwOnError: true,
			});
			onReviewEncoder?.(
				!uploadedProxies || completed?.transcodedBy === "server"
					? "server"
					: (uploadedProxies.encoder ?? "local"),
			);
			if (uploadedProxies && completed?.transcodedBy === "server") {
				onStep("PostPin couldn't use the review versions and encodes them itself.");
			}
		} catch (err) {
			aborted = true;
			// before the abort: a report after it would show the upload again
			reporter.stop();
			// Discard the uploaded parts, the export stays without media
			await abortUpload({
				client,
				path,
				body: {
					uploadId: upload.uploadId,
					...(proxyTargets.length > 0 && {
						proxies: proxyTargets.map(({ proxyId, uploadId }) => ({ proxyId, uploadId })),
					}),
				},
			}).catch(() => {});
			// the encoding may still run: clean up once it's done, without making the caller wait
			void reviewVersions.then(removeReviewVersions);
			throw err;
		} finally {
			reporter.stop();
		}
		// the review versions are only needed for the upload
		await removeReviewVersions();
		return diskRender ? { exportId, diskRender } : { exportId };
	} catch (err) {
		// the NLE is still rendering: the caller must not start anything new before it's done
		await diskRender;
		throw err;
	}
}
