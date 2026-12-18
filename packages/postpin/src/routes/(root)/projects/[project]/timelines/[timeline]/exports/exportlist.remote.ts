import { prisma } from "#lib/server/database.ts";
import { getMediaJobs } from "#lib/server/media.ts";
import { accessChecker, accessibleExports, authorize } from "#lib/server/org-access.ts";
import { query } from "$app/server";
import { displayAspect, renditionQuality } from "@postpin-io/shared/media/hls";
import { PICTURE_SIZE } from "#lib/server/export-aspect.ts";
import { exportActivity, withActivity } from "#lib/server/activity.ts";
import { accessPreviews } from "#lib/server/access-preview.ts";
import { clientUploadOf } from "#lib/server/export-upload.ts";

import * as valibot from "valibot";

export const getTimelineName = query(valibot.string(), async (timelineId) => {
	await authorize(
		"timeline",
		"read",
		{ type: "timeline", id: timelineId },
		{ throughExports: true },
	);
	const timeline = await prisma.timeline.findUniqueOrThrow({
		where: { id: timelineId },
		select: { name: true },
	});
	return timeline.name;
});

export const getExportList = query(valibot.string(), async (timelineId) => {
	// With just one export granted: the way to it, the list holds only that one
	const { member, target } = await authorize(
		"timeline",
		"read",
		{ type: "timeline", id: timelineId },
		{ throughExports: true },
	);
	const allowed = await accessChecker(member);
	const exports = await prisma.export.findMany({
		where: {
			timelineId,
			...accessibleExports(member),
		},
		include: {
			media: {
				include: {
					original: { select: { size: true, ...PICTURE_SIZE } },
					thumbnail: { select: { blurhash: true } },
					proxies: {
						select: { width: true, height: true, size: true },
						orderBy: { height: "desc" },
					},
				},
			},
		},
		orderBy: {
			createdAt: "desc",
		},
	});

	const scope = { projectId: target.projectId, timelineId };
	const activity = await exportActivity(exports.map((e) => e.id));
	const canGrant = (exportId: string) => allowed("grant", "create", { ...scope, exportId });
	// Only who may open the access list sees who's in it
	const preview = exports.some((e) => canGrant(e.id))
		? await accessPreviews(target.organizationId, [target.projectId!])
		: null;
	return {
		exports: await Promise.all(
			withActivity(exports, activity).map(async ({ media, ...e }) => {
				const at = { ...scope, exportId: e.id };
				return {
					...e,
					media: media && {
						id: media.id,
						status: media.status,
						aspect: displayAspect(media.original),
						thumbnail: media.thumbnail,
					},
					storage: media && storageOf(media),
					processingStep: media?.status === "PROCESSING" ? await processingStep(media.id) : null,
					/** the plugin's or PostPin Desktop's upload, as far as it reported */
					clientUpload: media && clientUploadOf(media),
					canRename: allowed("export", "rename", at),
					canDelete: allowed("export", "delete", at),
					canShare: allowed("shareLink", "create", at),
					/** Its access list */
					canGrant: canGrant(e.id),
					/** The faces on its access button, when they may open the list */
					access:
						preview && canGrant(e.id)
							? preview({
									type: "export",
									projectId: target.projectId!,
									timelineId,
									exportId: e.id,
								})
							: null,
				};
			}),
		),
		canUpload: allowed("export", "upload", scope),
	};
});

/** What the list says while the worker is busy with an export */
async function processingStep(mediaId: string): Promise<"processing" | "detecting-cuts"> {
	const jobs = await getMediaJobs(mediaId).catch(() => []);
	return jobs.some((j) => j.label === "Detecting cuts" && j.state === "active")
		? "detecting-cuts"
		: "processing";
}

type StoredMedia = {
	original: { size: bigint | null };
	proxies: { width: number | null; height: number | null; size: bigint | null }[];
	thumbnailSize: bigint | null;
	seekSpritesSize: bigint | null;
	shotThumbnailsSize: bigint | null;
};

/** Bytes per file of an export's media, for the size info in the list. */
function storageOf(media: StoredMedia) {
	const images =
		(media.thumbnailSize ?? 0n) + (media.seekSpritesSize ?? 0n) + (media.shotThumbnailsSize ?? 0n);
	const files = [
		{ label: "Original", size: media.original.size ?? 0n },
		...media.proxies.map((p) => ({
			// portrait proxies (1080x1920) are 1080p too
			label: p.height
				? `Proxy ${renditionQuality({ width: p.width ?? 0, height: p.height })}p`
				: "Proxy ?p",
			size: p.size ?? 0n,
		})),
		{ label: "Images", size: images },
	];
	return { files, total: files.reduce((sum, f) => sum + f.size, 0n) };
}
