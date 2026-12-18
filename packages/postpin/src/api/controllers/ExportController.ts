import { prisma } from "#lib/server/database.ts";
import {
	abortUpload,
	completeProxyUploads,
	completeUpload,
	createExport,
	initProxyUploads,
	initUpload,
	reportUploadProgress,
	resumeUpload,
	type CompleteUploadResponse,
	type ProbedOriginal,
	type ResumeUploadResponse,
	type InitUploadResponse,
	type ProxyUpload,
	type ProxyUploadRequest,
	type UploadedProxy,
} from "#lib/server/export-upload.ts";
import type { UploadedPart } from "@postpin-io/shared/storage";
import type { TimelineSnapshot } from "@postpin-io/shared/types/TimelineSnapshot";
import { isWebUpload, type CutLevel } from "@postpin-io/shared/logic/web-upload";
import type { UploadProgressReport } from "@postpin-io/shared/logic/upload-progress";
import {
	Body,
	Controller,
	Get,
	Path,
	Post,
	Put,
	Query,
	Response,
	Route,
	Security,
} from "@tsoa/runtime";
import { HttpError } from "../HttpError.ts";
import { apiAuthorize, apiPluginCall } from "../access.ts";

/** A web upload's snapshot is refined by the worker, an editing program's is the real timeline */
const processingOf = (snapshot: TimelineSnapshot) =>
	isWebUpload(snapshot)
		? { webUpload: true, detectCuts: snapshot.metadata.cutLevel !== "none" }
		: undefined;

/** Like the web app's export names (upload.remote.ts) */
const MAX_EXPORT_NAME = 100;

@Security("session")
@Route("v1/projects/{projectId}/timelines/{timelineId}/exports")
export class ExportController extends Controller {
	@Get("")
	public async getExports(
		@Path() projectId: string,
		@Path() timelineId: string,
		/** History shows uploads of originals, not empty exports or transfers still in progress. */
		@Query() uploadedOnly?: boolean,
	): Promise<{ exports: { id: string; createdAt: Date; name: string }[] }> {
		await apiAuthorize("timeline", "read", { type: "timeline", id: timelineId });

		const timeline = await prisma.timeline.findFirst({
			where: { id: timelineId, projectId },
			select: {
				exports: {
					...(uploadedOnly && {
						where: { media: { originalPending: false, status: { not: "PENDING" } } },
					}),
					select: { id: true, createdAt: true, name: true },
					orderBy: { createdAt: "desc" },
				},
			},
		});
		if (!timeline) {
			throw new HttpError(404, "Timeline not found");
		}
		return { exports: timeline.exports };
	}

	@Post("")
	@Response(404, "Export not found")
	public async createExport(
		@Path() projectId: string,
		@Path() timelineId: string,
		/** `name`: the export's name, at most 100 characters; left out or empty, the server names it */
		@Body()
		body: { nleTimelineId: string | null; nleProjectId: string | null; name?: string | null },
	): Promise<{ id: string }> {
		const name = body.name?.trim();
		if (name && name.length > MAX_EXPORT_NAME) {
			throw new HttpError(400, `The export name may have at most ${MAX_EXPORT_NAME} characters`);
		}
		return apiPluginCall(
			{ type: "timeline", id: timelineId },
			createExport({
				projectId,
				timelineId,
				...(name && { name }),
				nle: { nleTimelineId: body.nleTimelineId, nleProjectId: body.nleProjectId },
			}),
		);
	}

	/**
	 * Starts a multipart upload of the export's original file. PUT each part's bytes to its URL,
	 * keep the ETag response headers and pass them to complete-upload.
	 */
	@Post("{exportId}/init-upload")
	@Response(400, "Invalid file size")
	@Response(404, "Export not found")
	@Response(409, "Export media was already uploaded")
	@Response(413, "File too large or storage quota exceeded")
	@Response(422, "Invalid proxies, or the server transcodes itself")
	public async initUpload(
		@Path() projectId: string,
		@Path() timelineId: string,
		@Path() exportId: string,
		/**
		 * `proxies`: the review proxies the plugin encoded, when GET /v1/config says `plugin`.
		 * Left out, the server encodes them.
		 */
		@Body() body: { fileSize: number; proxies?: ProxyUploadRequest[] },
	): Promise<InitUploadResponse> {
		return apiPluginCall(
			{ type: "export", id: exportId },
			initUpload({
				exportId,
				path: { projectId, timelineId },
				fileSize: body.fileSize,
				proxies: body.proxies,
			}),
		);
	}

	/**
	 * Uploads for the review proxies the plugin encoded, after init-upload started the original
	 * without them: the plugin uploads the original while it still encodes. One per proxy, in
	 * request order; a second call replaces the first one's. Then pass them to complete-upload.
	 */
	@Post("{exportId}/init-proxy-uploads")
	@Response(404, "Export not found")
	@Response(409, "Media already processing or upload cancelled")
	@Response(413, "Storage quota exceeded")
	@Response(422, "Invalid proxies, or the server transcodes itself")
	public async initProxyUploads(
		@Path() projectId: string,
		@Path() timelineId: string,
		@Path() exportId: string,
		@Body() body: { proxies: ProxyUploadRequest[] },
	): Promise<{ proxies: ProxyUpload[] }> {
		return apiPluginCall(
			{ type: "export", id: exportId },
			initProxyUploads({ exportId, path: { projectId, timelineId }, proxies: body.proxies }),
		);
	}

	/**
	 * Call after all parts were PUT: assembles the original (and the proxies) in storage, stores the
	 * timeline snapshot and queues probing, thumbnailing and, without usable proxies, transcoding.
	 * Proxies that don't check out are dropped and the server encodes instead. A web upload's
	 * snapshot (a file without a timeline, from PostPin Desktop) is an estimate the worker improves
	 * by probing, and finds the cuts in, as for an upload on the website.
	 */
	@Post("{exportId}/complete-upload")
	@Response(404, "Export not found")
	@Response(409, "Upload missing or media already processing")
	public async completeUpload(
		@Path() projectId: string,
		@Path() timelineId: string,
		@Path() exportId: string,
		@Body()
		body: {
			uploadId: string;
			parts: UploadedPart[];
			timelineSnapshot: TimelineSnapshot;
			/** every proxy init-upload returned, after its parts were PUT */
			proxies?: UploadedProxy[];
		},
	): Promise<CompleteUploadResponse> {
		return apiPluginCall(
			{ type: "export", id: exportId },
			completeUpload({
				exportId,
				path: { projectId, timelineId },
				...body,
				processing: processingOf(body.timelineSnapshot),
			}),
		);
	}

	/**
	 * Proxies first, for a file without an editing program's timeline (PostPin Desktop): completes
	 * the proxies init-upload returned and starts the processing on them, so the export can be
	 * reviewed while the original still uploads; complete-upload adds it afterwards. The snapshot
	 * is a web upload's, timed by what the client probed. 422: the proxies didn't check out and
	 * were dropped, complete the upload without them and the server encodes.
	 */
	@Post("{exportId}/complete-proxies")
	@Response(404, "Export not found")
	@Response(409, "Upload cancelled or media already processing")
	@Response(422, "No proxies, or they don't check out")
	public async completeProxies(
		@Path() projectId: string,
		@Path() timelineId: string,
		@Path() exportId: string,
		@Body()
		body: {
			/** every proxy init-upload returned, after its parts were PUT */
			proxies: UploadedProxy[];
			/** shown as the timeline's clip */
			fileName: string;
			original: ProbedOriginal;
			/** how many cuts the worker looks for, "none" for one clip */
			cutLevel: CutLevel;
		},
	): Promise<void> {
		await apiPluginCall(
			{ type: "export", id: exportId },
			completeProxyUploads({ exportId, path: { projectId, timelineId }, ...body }),
		);
	}

	/**
	 * Picks an interrupted upload up again: the parts S3 has and fresh URLs for the rest. With
	 * `proxyId`, the upload of that proxy instead of the original's.
	 */
	@Post("{exportId}/resume-upload")
	@Response(404, "Export or proxy not found")
	@Response(409, "Upload cancelled, expired or media already processing")
	@Response(413, "Storage quota exceeded")
	public async resumeUpload(
		@Path() projectId: string,
		@Path() timelineId: string,
		@Path() exportId: string,
		@Body() body: { uploadId: string; proxyId?: string },
	): Promise<ResumeUploadResponse> {
		return apiPluginCall(
			{ type: "export", id: exportId },
			resumeUpload({ exportId, path: { projectId, timelineId }, ...body }),
		);
	}

	/**
	 * How far the upload is, every few seconds while it runs (the parts go straight to storage, so
	 * the server doesn't know otherwise). The web app shows it, and a report that stops coming
	 * shows the upload as stalled. Ignored once the upload is complete.
	 */
	@Put("{exportId}/upload-progress")
	@Response(404, "Export not found")
	public async reportUploadProgress(
		@Path() projectId: string,
		@Path() timelineId: string,
		@Path() exportId: string,
		@Body() body: UploadProgressReport,
	): Promise<void> {
		await apiPluginCall(
			{ type: "export", id: exportId },
			reportUploadProgress({ exportId, path: { projectId, timelineId }, report: body }),
		);
	}

	/** Discards an unfinished multipart upload, so its parts don't linger in storage. */
	@Post("{exportId}/abort-upload")
	@Response(404, "Export not found")
	@Response(409, "Media already processing")
	public async abortUpload(
		@Path() projectId: string,
		@Path() timelineId: string,
		@Path() exportId: string,
		@Body() body: { uploadId: string; proxies?: { proxyId: string; uploadId: string }[] },
	): Promise<void> {
		await apiPluginCall(
			{ type: "export", id: exportId },
			abortUpload({
				exportId,
				path: { projectId, timelineId },
				uploadId: body.uploadId,
				proxies: body.proxies,
			}),
		);
	}
}
