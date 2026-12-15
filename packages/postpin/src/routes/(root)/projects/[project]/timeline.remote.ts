import { prisma } from "#lib/server/database.ts";
import {
	accessChecker,
	accessibleExports,
	authorize,
	visibleTimelines,
} from "#lib/server/org-access.ts";
import { query } from "$app/server";
import { latestExportsWithAspect, PICTURE_SIZE } from "#lib/server/export-aspect.ts";
import { timelineActivity, withActivity } from "#lib/server/activity.ts";
import { accessPreviews } from "#lib/server/access-preview.ts";

import * as valibot from "valibot";

export const getTimelines = query(valibot.string(), async (projectId) => {
	const { member, target } = await authorize("project", "read", {
		type: "project",
		id: projectId,
	});
	const project = await prisma.project.findUniqueOrThrow({
		where: { id: projectId },
		select: { name: true },
	});
	const timelines = await prisma.timeline.findMany({
		where: {
			projectId,
			...visibleTimelines(member),
		},
		include: {
			// The picture: the latest one they can open (with one export granted, that one)
			exports: {
				where: accessibleExports(member),
				include: {
					media: {
						include: {
							original: { select: PICTURE_SIZE },
							thumbnail: { select: { blurhash: true } },
						},
					},
				},
				orderBy: {
					createdAt: "desc",
				},
				take: 1,
			},
		},
	});
	const allowed = await accessChecker(member);
	const activity = await timelineActivity(timelines);
	const canShare = (timelineId: string) => allowed("grant", "create", { projectId, timelineId });
	// Only who may open the access list sees who's in it
	const preview = timelines.some((t) => canShare(t.id))
		? await accessPreviews(target.organizationId, [projectId])
		: null;
	return {
		projectName: project.name,
		canCreate: allowed("timeline", "create", { projectId }),
		timelines: withActivity(timelines, activity).map((t) => ({
			...latestExportsWithAspect(t),
			canRename: allowed("timeline", "rename", { projectId, timelineId: t.id }),
			canDelete: allowed("timeline", "delete", { projectId, timelineId: t.id }),
			canShare: canShare(t.id),
			/** The faces on its access button, when they may open the list */
			access:
				preview && canShare(t.id)
					? preview({ type: "timeline", projectId, timelineId: t.id })
					: null,
			canShareLink: allowed("shareLink", "create", { projectId, timelineId: t.id }),
			canUpload: allowed("export", "upload", { projectId, timelineId: t.id }),
		})),
	};
});
