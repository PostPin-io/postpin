import { prisma } from "#lib/server/database.ts";
import { getMediaJobs } from "#lib/server/media.ts";
import { accessChecker, accessibleExports, authorize } from "#lib/server/org-access.ts";
import { query } from "$app/server";
import { displayAspect, renditionQuality } from "@postpin-io/shared/media/hls";
import { PICTURE_SIZE } from "#lib/server/export-aspect.ts";
import { exportActivity, withActivity } from "#lib/server/activity.ts";

import * as valibot from "valibot";

export const getTimelineName = query(valibot.string(), async (timelineId) => {
	await authorize("timeline", "read", { type: "timeline", id: timelineId });
	const timeline = await prisma.timeline.findUniqueOrThrow({
		where: { id: timelineId },
		select: { name: true },
	});
	return timeline.name;
});

export const getExportList = query(valibot.string(), async (timelineId) => {
	const { member, target } = await authorize("timeline", "read", {
		type: "timeline",
		id: timelineId,
	});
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
	return {
		exports: await Promise.all(
			withActivity(exports, activity).map(async ({ media, ...e }) => ({
				...e,
				media: media && {
					id: media.id,
					status: media.status,
					aspect: displayAspect(media.original),
					thumbnail: media.thumbnail,
				},
				storage: media && storageOf(media),
				processingStep: media?.status === "PROCESSING" ? await processingStep(media.id) : null,
				canRename: allowed("export", "rename", scope),
				canDelete: allowed("export", "delete", scope),
				canShare: allowed("shareLink", "create", scope),
			})),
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
