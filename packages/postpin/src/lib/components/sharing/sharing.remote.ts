import { error } from "@sveltejs/kit";
import { getRequestEvent, query } from "$app/server";
import { prisma } from "#lib/server/database.ts";
import * as v from "valibot";
import { accessChecker, authorize } from "#lib/server/org-access.ts";

/**
 * One level on the way to what is being shared, project first. canGrant: its access list may be
 * opened (the access dialog's breadcrumbs switch to it). canInvite: someone new may be invited by
 * e-mail into it, from its access list
 */
export type SharingLevel = {
	type: "project" | "timeline" | "export";
	id: string;
	name: string;
	canGrant: boolean;
	canInvite: boolean;
};

// The most specific id given decides what is being shared: export, then timeline, then project.
export const getSharingTarget = query(
	v.object({
		projectId: v.string(),
		timelineId: v.optional(v.string()),
		exportId: v.optional(v.string()),
	}),
	async (input) => {
		const { user } = getRequestEvent().locals;
		if (!user) error(401, "Not signed in");

		const { projectId, timelineId, exportId } = input;

		const projectWhere = {
			id: projectId,
			organization: { members: { some: { userId: user.id } } },
		};
		const projectSelect = {
			select: { id: true, name: true, organization: { select: { slug: true } } },
		};

		if (exportId && timelineId) {
			const exp = await prisma.export.findFirst({
				where: { id: exportId, timelineId, timeline: { projectId, project: projectWhere } },
				select: {
					id: true,
					name: true,
					timeline: { select: { id: true, name: true, project: projectSelect } },
				},
			});
			if (!exp) error(404, "Export not found");
			const { member } = await authorize("export", "read", { type: "export", id: exportId });
			const allowed = await accessChecker(member);
			const { project, ...timeline } = exp.timeline;
			return {
				type: "export" as const,
				id: exp.id,
				name: exp.name,
				timelineName: timeline.name,
				organizationSlug: project.organization.slug,
				path: [
					{
						type: "project",
						id: project.id,
						name: project.name,
						canGrant: allowed("grant", "create", { projectId }),
						canInvite: allowed("invitation", "create", { projectId }),
					},
					{
						type: "timeline",
						id: timeline.id,
						name: timeline.name,
						canGrant: allowed("grant", "create", { projectId, timelineId }),
						canInvite: allowed("invitation", "create", { projectId, timelineId }),
					},
					{
						type: "export",
						id: exp.id,
						name: exp.name,
						canGrant: allowed("grant", "create", { projectId, timelineId, exportId }),
						canInvite: allowed("invitation", "create", { projectId, timelineId, exportId }),
					},
				] satisfies SharingLevel[],
			};
		}

		if (timelineId) {
			const timeline = await prisma.timeline.findFirst({
				where: { id: timelineId, projectId, project: projectWhere },
				select: { id: true, name: true, project: projectSelect },
			});
			const { member } = await authorize(
				"timeline",
				"read",
				{ type: "timeline", id: timelineId },
				{ throughExports: true },
			);
			if (!timeline) error(404, "Timeline not found");
			const allowed = await accessChecker(member);
			const { project } = timeline;
			return {
				type: "timeline" as const,
				id: timeline.id,
				name: timeline.name,
				organizationSlug: project.organization.slug,
				path: [
					{
						type: "project",
						id: project.id,
						name: project.name,
						canGrant: allowed("grant", "create", { projectId }),
						canInvite: allowed("invitation", "create", { projectId }),
					},
					{
						type: "timeline",
						id: timeline.id,
						name: timeline.name,
						canGrant: allowed("grant", "create", { projectId, timelineId }),
						canInvite: allowed("invitation", "create", { projectId, timelineId }),
					},
				] satisfies SharingLevel[],
			};
		}

		const project = await prisma.project.findFirst({ where: projectWhere, ...projectSelect });
		if (!project) error(404, "Project not found");
		const { member } = await authorize("project", "read", { type: "project", id: projectId });
		const allowed = await accessChecker(member);
		return {
			type: "project" as const,
			id: project.id,
			name: project.name,
			organizationSlug: project.organization.slug,
			path: [
				{
					type: "project",
					id: project.id,
					name: project.name,
					canGrant: allowed("grant", "create", { projectId }),
					canInvite: allowed("invitation", "create", { projectId }),
				},
			] satisfies SharingLevel[],
		};
	},
);
