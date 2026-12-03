import { prisma } from "#lib/server/database.ts";
import { accessChecker, accessibleTimelines, authorize } from "#lib/server/org-access.ts";
import { query } from "$app/server";
import { latestExportsWithAspect, PICTURE_SIZE } from "#lib/server/export-aspect.ts";
import { timelineActivity, withActivity } from "#lib/server/activity.ts";

import * as valibot from "valibot";

export const getTimelines = query(valibot.string(), async (projectId) => {
	const { member } = await authorize("project", "read", { type: "project", id: projectId });
	const project = await prisma.project.findUniqueOrThrow({
		where: { id: projectId },
		select: { name: true },
	});
	const timelines = await prisma.timeline.findMany({
		where: {
			projectId,
			...accessibleTimelines(member),
		},
		include: {
			exports: {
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
	return {
		projectName: project.name,
		canCreate: allowed("timeline", "create", { projectId }),
		timelines: withActivity(timelines, activity).map((t) => ({
			...latestExportsWithAspect(t),
			canRename: allowed("timeline", "rename", { projectId, timelineId: t.id }),
			canDelete: allowed("timeline", "delete", { projectId, timelineId: t.id }),
			canShare: allowed("grant", "create", { projectId, timelineId: t.id }),
			canShareLink: allowed("shareLink", "create", { projectId, timelineId: t.id }),
			canUpload: allowed("export", "upload", { projectId, timelineId: t.id }),
		})),
	};
});
