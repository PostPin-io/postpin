import { prisma } from "#lib/server/database.ts";
import {
	accessChecker,
	accessibleExports,
	getActiveMember,
	visibleProjects,
	visibleTimelines,
} from "#lib/server/org-access.ts";
import { query } from "$app/server";
import { latestExportsWithAspect, PICTURE_SIZE } from "#lib/server/export-aspect.ts";
import { projectActivity, withActivity } from "#lib/server/activity.ts";
import { accessPreviews } from "#lib/server/access-preview.ts";

export const getProjects = query(async () => {
	const member = await getActiveMember();
	if (!member) return { canCreate: false, projects: [] };

	const allowed = await accessChecker(member);

	const projects = await prisma.project.findMany({
		where: visibleProjects(member),
		include: {
			timelines: {
				where: visibleTimelines(member),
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
			},
		},
	});

	const activity = await projectActivity(projects, visibleTimelines(member));
	const canShare = (projectId: string) => allowed("grant", "create", { projectId });
	// Only who may open the access list sees who's in it
	const shared = projects.filter((p) => canShare(p.id)).map((p) => p.id);
	const preview = shared.length ? await accessPreviews(member.organizationId, shared) : null;

	return {
		canCreate: allowed("project", "create", { projectId: null }),
		projects: withActivity(projects, activity).map((p) => ({
			...p,
			timelines: p.timelines.map(latestExportsWithAspect),
			canRename: allowed("project", "rename", { projectId: p.id }),
			canDelete: allowed("project", "delete", { projectId: p.id }),
			canShare: canShare(p.id),
			/** The faces on its access button, when they may open the list */
			access: preview && canShare(p.id) ? preview({ type: "project", projectId: p.id }) : null,
			// in any of its timelines: where a dropped video may go. Not with just an export granted
			canUpload:
				allowed("export", "upload", { projectId: p.id }) ||
				p.timelines.some((t) => allowed("export", "upload", { projectId: p.id, timelineId: t.id })),
		})),
	};
});
