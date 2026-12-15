import { auth } from "#lib/server/auth.ts";
import { prisma } from "#lib/server/database.ts";
import { joinWithAccess } from "#lib/server/grants.ts";
import { GrantRole, OrgRole } from "@postpin-io/shared/db/enums";
import { command, getRequestEvent, query } from "$app/server";
import { error } from "@sveltejs/kit";
import * as v from "valibot";
async function findEnabledLink(token: string) {
	return prisma.inviteLink.findFirst({
		// A link whose creator's account is gone has nobody vouching for it anymore
		where: { token, enabled: true, createdById: { not: null } },
		include: {
			organization: { select: { id: true, name: true } },
			project: { select: { name: true } },
			timeline: { select: { name: true, project: { select: { name: true } } } },
		},
	});
}

/** "Project X" or "Project X / Timeline Y", null for org-level links */
const targetName = (link: NonNullable<Awaited<ReturnType<typeof findEnabledLink>>>) =>
	link.timeline
		? `${link.timeline.project.name} / ${link.timeline.name}`
		: (link.project?.name ?? null);

export const getInviteLinkInfo = query(v.string(), async (token) => {
	const link = await findEnabledLink(token);
	const user = getRequestEvent().locals.user;
	return {
		valid: !!link,
		organizationName: link?.organization.name ?? null,
		targetName: link ? targetName(link) : null,
		role: link?.role ?? null,
		/** What they may do in the project or timeline of the link */
		grantRole:
			link && (link.projectId || link.timelineId) ? (link.grantRole ?? GrantRole.MANAGER) : null,
		/** A member link into the organization that lets who joins start projects */
		canCreateProjects:
			!!link &&
			!link.projectId &&
			!link.timelineId &&
			link.role === OrgRole.MEMBER &&
			link.canCreateProjects,
		signedIn: !!user,
		alreadyMember:
			!!link && !!user?.memberships.some((m) => m.organizationId === link.organizationId),
	};
});

export const joinViaLink = command(v.string(), async (token) => {
	const { locals, request } = getRequestEvent();
	const signedInUser = locals.user;
	if (!signedInUser) error(401, "Not signed in");

	const link = await findEnabledLink(token);
	if (!link) error(404, "This invite link is no longer valid");

	// Existing members keep their role and their "Can create projects", but a project/timeline link
	// still grants access. Whether a new member may start projects is set per link (only links into
	// the organization itself can have it on)
	const intoTarget = !!(link.projectId || link.timelineId);
	await prisma.$transaction((tx) =>
		joinWithAccess(tx, {
			organizationId: link.organizationId,
			userId: signedInUser.id,
			role: link.role,
			canCreateProjects: !intoTarget && link.canCreateProjects,
			raiseExisting: false,
			grants: intoTarget
				? [
						{
							// The link's role there: a reviewer link reviews
							role: link.grantRole ?? GrantRole.MANAGER,
							projectId: link.projectId,
							timelineId: link.timelineId,
							exportId: null,
							createdById: link.createdById,
						},
					]
				: [],
		}),
	);

	await auth.api.setActiveOrganization({
		headers: request.headers,
		body: { organizationId: link.organizationId },
	});
});
