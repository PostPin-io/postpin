import { prisma } from "#lib/server/database.ts";
import {
	accessChecker,
	accessibleProjects,
	accessibleTimelines,
	getActiveMember,
} from "#lib/server/org-access.ts";
import { query } from "$app/server";
import { latestExportsWithAspect, PICTURE_SIZE } from "#lib/server/export-aspect.ts";
import { projectActivity, withActivity } from "#lib/server/activity.ts";

export const getProjects = query(async () => {
	const member = await getActiveMember();
	if (!member) return { canCreate: false, projects: [] };

	const allowed = await accessChecker(member);

	const projects = await prisma.project.findMany({
		where: accessibleProjects(member),
		include: {
			timelines: {
				where: accessibleTimelines(member),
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
			},
		},
	});

	const activity = await projectActivity(projects, accessibleTimelines(member));

	return {
		canCreate: allowed("project", "create", { projectId: null }),
		projects: withActivity(projects, activity).map((p) => ({
			...p,
			timelines: p.timelines.map(latestExportsWithAspect),
			canRename: allowed("project", "rename", { projectId: p.id }),
			canDelete: allowed("project", "delete", { projectId: p.id }),
			canShare: allowed("grant", "create", { projectId: p.id }),
			// in any of its timelines: where a dropped video may go
			canUpload: allowed("export", "upload", { projectId: p.id, loose: true }),
		})),
	};
});
