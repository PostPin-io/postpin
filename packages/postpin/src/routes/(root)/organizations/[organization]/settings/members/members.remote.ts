import {
	can,
	canChangeCreateProjects,
	canChangeRole,
	canInviteAs,
	GRANT_ROLES,
	grantRoleAllows,
	INVITE_ROLES,
	canRemoveMember,
	isOrgWide,
	ORG_WIDE_ROLES,
	ORG_ROLES,
	orgRoleAllows,
	suggestedGrantRole,
} from "#lib/roles.ts";

import { prisma } from "#lib/server/database.ts";
import { INVITATION_TTL_MS, sendInvitationEmail } from "#lib/server/invitations.ts";
import { authorize, grantScope, requireOrgRole } from "#lib/server/org-access.ts";
import { command, query } from "$app/server";
import { GrantRole, Prisma, OrgRole } from "@postpin-io/shared/db";
import { error } from "@sveltejs/kit";
import * as v from "valibot";
import { grantColumns, InvitationTarget, InviteTarget, targetColumns } from "#lib/invite-target.ts";
import { createInvitationGrant } from "#lib/server/grants.ts";
import {
	newInviteToken,
	revokeInvitesOf,
	revokeInvitesOutsideGrants,
} from "#lib/server/invite-links.ts";

export const getOrg = query(v.string(), async (slug) => {
	const org = await prisma.organization.findUnique({ where: { slug } });
	if (!org) error(404, "Organization not found");

	const me = await requireOrgRole(org.id, OrgRole.MEMBER);
	const orgWide = isOrgWide(me.role);

	const myGrants = orgWide
		? []
		: await prisma.memberGrant.findMany({
				where: { memberId: me.id },
				select: {
					role: true,
					projectId: true,
					timelineId: true,
					exportId: true,
					timeline: { select: { projectId: true } },
					export: { select: { timelineId: true, timeline: { select: { projectId: true } } } },
				},
			});
	/** Where a member or invitation grant points, as a filter both kinds of grant take */
	type GrantPlace = {
		projectId?: string;
		timelineId?: string;
		exportId?: string;
		timeline?: { projectId: string };
		export?: { timelineId?: string; timeline?: { projectId: string } };
	};
	/** Grants (of anyone) at or below one of `grants`: in the places those open */
	const atOrBelow = (grants: typeof myGrants): GrantPlace[] =>
		grants.flatMap<GrantPlace>((g) =>
			g.projectId
				? [
						{ projectId: g.projectId },
						{ timeline: { projectId: g.projectId } },
						{ export: { timeline: { projectId: g.projectId } } },
					]
				: g.timelineId
					? [{ timelineId: g.timelineId }, { export: { timelineId: g.timelineId } }]
					: [{ exportId: g.exportId! }],
		);
	/** Grants on the project or timeline above one of `grants`: they open the same place */
	const above = (grants: typeof myGrants): GrantPlace[] =>
		grants.flatMap<GrantPlace>((g) =>
			g.projectId
				? []
				: g.timelineId
					? [{ projectId: g.timeline!.projectId }]
					: [{ projectId: g.export!.timeline.projectId }, { timelineId: g.export!.timelineId }],
		);
	// Invitations name who is invited: only where they may manage people (Manager), and only for
	// what lies in there, not the rest of the project
	const managed = myGrants.filter((g) => grantRoleAllows(g.role, "invitation", "read"));

	const canSeeInvitations =
		orgRoleAllows(me.role, "invitation", "read") && (orgWide || managed.length > 0);
	const scope = await grantScope(me);

	const [members, invitations, ownerCount] = await Promise.all([
		prisma.member.findMany({
			where: {
				organizationId: org.id,
				...(orgWide
					? {}
					: {
							OR: [
								{ id: me.id },
								{ role: { in: ORG_WIDE_ROLES } },
								// Colleagues in something they see themselves, not the whole project
								{
									memberGrants: { some: { OR: [...atOrBelow(myGrants), ...above(myGrants)] } },
								},
							],
						}),
			},
			include: { user: { select: { id: true, name: true, email: true } } },
		}),
		canSeeInvitations
			? prisma.invitation.findMany({
					where: {
						organizationId: org.id,
						status: "pending",
						...(orgWide ? {} : { grants: { some: { OR: atOrBelow(managed) } } }),
					},
					include: {
						// What it was sent for: managing it is checked against that, like authorize()
						grants: {
							select: {
								projectId: true,
								timelineId: true,
								exportId: true,
								timeline: { select: { projectId: true } },
								export: { select: { timelineId: true, timeline: { select: { projectId: true } } } },
							},
							orderBy: { createdAt: "asc" },
							take: 1,
						},
					},
					orderBy: { createdAt: "desc" },
				})
			: [],
		prisma.member.count({ where: { organizationId: org.id, role: OrgRole.OWNER } }),
	]);

	/** Same rule as `grantAt` in authorize(): on its first grant, strict; org-level never */
	const grantOn = (i: (typeof invitations)[number]) => {
		const first = i.grants[0];
		if (!first) return null;
		const projectId =
			first.projectId ?? first.timeline?.projectId ?? first.export!.timeline.projectId;
		const timelineId = first.timelineId ?? first.export?.timelineId ?? null;
		return scope.covers(projectId, timelineId, first.exportId);
	};

	return {
		id: org.id,
		name: org.name,
		slug: org.slug,
		myRole: me.role,
		myMemberId: me.id,
		canManageInviteLinks: orgRoleAllows(me.role, "inviteLink", "read") && orgWide,
		canSeeInvitations,
		/** The e-mail form creates org-level invitations, which need an org-wide role */
		canInviteToOrg: can(me.role, "invitation", "create"),
		inviteRoles: INVITE_ROLES.filter((r) => canInviteAs(me.role, r)),

		members: members.map((m) => ({
			...m,
			assignableRoles: ORG_ROLES.filter((r) => canChangeRole(me.role, m.role, r, ownerCount)),
			/** Same rule as setMemberCanCreateProjects */
			canChangeCreateProjects: canChangeCreateProjects(me.role, m.role),
			canViewGrants: !isOrgWide(m.role),
			/** Same rule as removeMember; yourself → "leave organization" instead */
			canRemove: m.id !== me.id && canRemoveMember(me.role, m.role, ownerCount),
		})),

		invitations: invitations.map(({ grants, ...i }) => {
			const ctx = { isOwn: i.inviterId === me.userId, grant: grantOn({ ...i, grants }) };
			return {
				...i,
				canUpdate: can(me.role, "invitation", "update", ctx) && canInviteAs(me.role, i.role),
				/** Same rule as setInvitationCanCreateProjects: who may change its role, for members */
				canChangeCreateProjects:
					i.role === OrgRole.MEMBER &&
					can(me.role, "invitation", "update", ctx) &&
					canChangeCreateProjects(me.role, i.role),
				canDelete: can(me.role, "invitation", "delete", ctx),
				/** Same rule as resendInvitation */
				canResend: can(me.role, "invitation", "update", ctx) && canInviteAs(me.role, i.role),
			};
		}),
	};
});

export const changeInvitationRole = command(
	v.object({
		invitationId: v.string(),
		role: v.picklist(INVITE_ROLES),
	}),
	async ({ invitationId, role }) => {
		const { member: me } = await authorize("invitation", "update", {
			type: "invitation",
			id: invitationId,
		});
		const invitation = await prisma.invitation.findUnique({
			where: { id: invitationId },
		});
		if (!invitation) error(404, "Invitation not found");
		if (!(canInviteAs(me.role, role) && canInviteAs(me.role, invitation.role)))
			error(403, "You cannot invite someone with a higher role");
		if (invitation.status != "pending") error(400, "Invitation is not pending");
		if (invitation.expiresAt < new Date()) error(400, "Invitation has expired");
		return await prisma.invitation.update({
			where: { id: invitationId },
			data: { role },
		});
	},
);

/**
 * Switches "Can create projects" of a pending invitation into the organization: what they get on
 * joining. For member invitations; admins invite (members manage only their own project invites).
 */
export const setInvitationCanCreateProjects = command(
	v.object({ invitationId: v.string(), canCreateProjects: v.boolean() }),
	async ({ invitationId, canCreateProjects }) => {
		const { member: me } = await authorize("invitation", "update", {
			type: "invitation",
			id: invitationId,
		});
		const invitation = await prisma.invitation.findUnique({ where: { id: invitationId } });
		if (!invitation) error(404, "Invitation not found");
		if (!canChangeCreateProjects(me.role, invitation.role)) error(403, "Not allowed");
		if (invitation.status !== "pending") error(400, "Invitation is not pending");
		await prisma.invitation.update({ where: { id: invitationId }, data: { canCreateProjects } });
	},
);

/** Own command instead of better-auth's, so Members can revoke their own project/timeline invites */
export const cancelInvitation = command(v.string(), async (invitationId) => {
	await authorize("invitation", "delete", { type: "invitation", id: invitationId });
	const { count } = await prisma.invitation.updateMany({
		where: { id: invitationId, status: "pending" },
		data: { status: "canceled" },
	});
	if (count === 0) error(400, "Invitation is not pending");
});

const linkRole = v.picklist(INVITE_ROLES);
/** Disabling / resetting a link = deleting it in matrix terms: Member only own, Admin+ all */
function assertMayManageLink(role: OrgRole, grant: GrantRole | null, isOwn: boolean) {
	if (!can(role, "inviteLink", "delete", { isOwn, grant })) {
		error(403, "Only the person who created this link or an admin can change it");
	}
}

export const getInviteLinks = query(InviteTarget, async (target) => {
	const { user, member, target: resolved, grant } = await authorize("inviteLink", "read", target);
	const links = await prisma.inviteLink.findMany({
		where: { organizationId: resolved.organizationId, ...targetColumns(target) },
		include: { createdBy: { select: { name: true } } },
	});
	// Member sees only roles they may hand out (Member/Reviewer), Admin+ all invite roles
	return INVITE_ROLES.filter((r) => canInviteAs(member.role, r)).map((role) => {
		const link = links.find(
			(l) =>
				l.role === role && (target.type === "organization" || l.grantRole === GrantRole.MANAGER),
		);
		// A disabled link is gone for good: turning it on again issues a new token
		const live = link?.enabled ? link : undefined;
		/** No live link → anyone allowed to create one; live → creator or Admin+ */
		const canManage =
			!live ||
			can(member.role, "inviteLink", "delete", { isOwn: live.createdById === user.id, grant });
		// Only member links into the organization have "Can create projects", for who joins
		const hasSwitch = !!live && target.type === "organization" && role === OrgRole.MEMBER;
		return {
			role,
			token: live?.token ?? null,
			enabled: !!live,
			canCreateProjects: hasSwitch ? live!.canCreateProjects : null,
			/** Who manages the link and may switch it for members may switch it for who joins */
			canChangeCreateProjects: hasSwitch && canManage && canChangeCreateProjects(member.role, role),
			createdBy: live
				? { name: live.createdBy?.name ?? null, isYou: live.createdById === user.id }
				: null,
			canManage,
		};
	});
});

export const setInviteLinkEnabled = command(
	v.object({ target: InviteTarget, role: linkRole, enabled: v.boolean() }),
	async ({ target, role, enabled }) => {
		const {
			user,
			member,
			target: resolved,
			grant,
		} = await authorize("inviteLink", "create", target);
		if (!canInviteAs(member.role, role)) error(403, "You cannot create links for a higher role");

		const where = {
			organizationId: resolved.organizationId,
			role,
			// A project or timeline link manages there, as a member link always did
			grantRole: target.type === "organization" ? null : GrantRole.MANAGER,
			...targetColumns(target),
		};
		const existing = await prisma.inviteLink.findFirst({ where });

		if (existing?.enabled) {
			if (!enabled) {
				assertMayManageLink(member.role, grant, existing.createdById === user.id);
				await prisma.inviteLink.update({ where: { id: existing.id }, data: { enabled: false } });
			}
		} else if (existing) {
			// Turning a link back on must not revive a URL that was switched off (it may have been
			// forwarded), so it gets a new token and counts as created by whoever turned it on
			if (enabled) {
				await prisma.inviteLink.update({
					where: { id: existing.id },
					data: { enabled: true, token: newInviteToken(), createdById: user.id },
				});
			}
		} else if (enabled) {
			try {
				await prisma.inviteLink.create({
					data: {
						...where,
						enabled,
						token: newInviteToken(),
						createdById: user.id,
						// Like the e-mail invite: on by default for the team, switched off per link
						canCreateProjects: target.type === "organization",
					},
				});
			} catch (e) {
				// two people enabling the same link at once → unique index wins
				if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
					error(409, "This link was just created by someone else, please reload");
				}
				throw e;
			}
		}
		await getInviteLinks(target).refresh();
	},
);

export const resetInviteLink = command(
	v.object({ target: InviteTarget, role: linkRole }),
	async ({ target, role }) => {
		const {
			user,
			member,
			target: resolved,
			grant,
		} = await authorize("inviteLink", "create", target);
		if (!canInviteAs(member.role, role)) error(403, "You cannot reset links for a higher role");

		const existing = await prisma.inviteLink.findFirst({
			where: {
				organizationId: resolved.organizationId,
				role,
				grantRole: target.type === "organization" ? null : GrantRole.MANAGER,
				...targetColumns(target),
			},
		});
		if (!existing?.enabled) error(404, "Invite link not found");
		assertMayManageLink(member.role, grant, existing.createdById === user.id);

		await prisma.inviteLink.update({
			where: { id: existing.id },
			data: { token: newInviteToken() },
		});
		await getInviteLinks(target).refresh();
	},
);

/** "Can create projects" of a member link into the organization: for who joins from now on */
export const setInviteLinkCanCreateProjects = command(
	v.object({ target: InviteTarget, role: linkRole, canCreateProjects: v.boolean() }),
	async ({ target, role, canCreateProjects }) => {
		if (target.type !== "organization") error(400, "Only links into the organization have this");
		const {
			user,
			member,
			target: resolved,
			grant,
		} = await authorize("inviteLink", "create", target);
		if (!canChangeCreateProjects(member.role, role)) error(403, "Not allowed");

		const existing = await prisma.inviteLink.findFirst({
			where: {
				organizationId: resolved.organizationId,
				role,
				grantRole: null,
				...targetColumns(target),
			},
		});
		if (!existing?.enabled) error(404, "Invite link not found");
		assertMayManageLink(member.role, grant, existing.createdById === user.id);

		await prisma.inviteLink.update({ where: { id: existing.id }, data: { canCreateProjects } });
		await getInviteLinks(target).refresh();
	},
);

export const changeMemberRole = command(
	v.object({ memberId: v.string(), role: v.picklist(ORG_ROLES) }),
	async ({ memberId, role }) => {
		const { member: me } = await authorize("member", "updateRole", {
			type: "member",
			id: memberId,
		});

		// Isolation Type Serializable: two owners demoting each other at the same time must not leave zero owners
		await prisma.$transaction(
			async (tx) => {
				const target = await tx.member.findUniqueOrThrow({ where: { id: memberId } });
				const ownerCount = await tx.member.count({
					where: { organizationId: target.organizationId, role: OrgRole.OWNER },
				});
				if (!canChangeRole(me.role, target.role, role, ownerCount)) error(403, "Not allowed");
				await tx.member.update({ where: { id: memberId }, data: { role } });
				await revokeInvitesOf(tx, target, role);
				// Admin → Member: from now on only their grants count, not the whole org
				await revokeInvitesOutsideGrants(tx, { ...target, role });
			},
			{ isolationLevel: "Serializable" },
		);
	},
);

/** Switches "Can create projects" of a member. Owners and admins always may, they have no switch. */
export const setMemberCanCreateProjects = command(
	v.object({ memberId: v.string(), canCreateProjects: v.boolean() }),
	async ({ memberId, canCreateProjects }) => {
		const { member: me } = await authorize("member", "updateRole", {
			type: "member",
			id: memberId,
		});
		const target = await prisma.member.findUniqueOrThrow({ where: { id: memberId } });
		if (!canChangeCreateProjects(me.role, target.role)) error(403, "Not allowed");
		await prisma.member.update({ where: { id: memberId }, data: { canCreateProjects } });
	},
);

export const removeMember = command(v.string(), async (memberId) => {
	const { member: me } = await authorize("member", "remove", { type: "member", id: memberId });

	if (memberId === me.id) error(400, "Use 'leave organization' to remove yourself");

	try {
		await prisma.$transaction(
			async (tx) => {
				const target = await tx.member.findUniqueOrThrow({ where: { id: memberId } });
				const ownerCount = await tx.member.count({
					where: { organizationId: target.organizationId, role: OrgRole.OWNER },
				});
				if (!canRemoveMember(me.role, target.role, ownerCount)) error(403, "Not allowed");

				await tx.member.delete({ where: { id: memberId } });
				await revokeInvitesOf(tx, target, null);
				await tx.session.updateMany({
					where: { userId: target.userId, activeOrganizationId: target.organizationId },
					data: { activeOrganizationId: null },
				});
				await tx.user.updateMany({
					where: { id: target.userId, lastActiveOrganizationId: target.organizationId },
					data: { lastActiveOrganizationId: null },
				});
			},
			{ isolationLevel: "Serializable" },
		);
	} catch (e) {
		if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2034") {
			error(409, "The member list changed at the same time, please try again");
		}
		throw e;
	}

	const org = await prisma.organization.findUniqueOrThrow({
		where: { id: me.organizationId },
		select: { slug: true },
	});
	await getOrg(org.slug).refresh();
});

export const inviteMember = command(
	v.object({
		email: v.pipe(v.string(), v.trim(), v.toLowerCase(), v.email()),
		role: v.picklist(INVITE_ROLES),
		target: InvitationTarget,
		/**
		 * What they may do in the project, timeline or export; default: Editor for who may create
		 * projects, otherwise Reviewer
		 */
		grantRole: v.optional(v.picklist(GRANT_ROLES)),
		/**
		 * Into the organization itself: may they start projects once they join (default yes, they
		 * are on the team). Invited into a project, timeline or export: never
		 */
		canCreateProjects: v.optional(v.boolean()),
	}),
	async ({ email, role, target, grantRole, canCreateProjects: createsProjects }) => {
		const { user, member: me, target: resolved } = await authorize("invitation", "create", target);
		if (!canInviteAs(me.role, role)) error(403, "Not allowed");

		const alreadyMember = await prisma.member.count({
			where: { organizationId: resolved.organizationId, user: { email } },
		});
		// existing members get access via a grant, not an invitation
		if (alreadyMember) error(409, "Already a member of this organization");

		const organizationId = resolved.organizationId;
		const expiresAt = new Date(Date.now() + INVITATION_TTL_MS);
		const columns = grantColumns(target);

		// One pending invitation per person: inviting them again, also from somewhere else, adds the
		// access to it and sends it again. Its role changes only for who may manage it
		const existing = await prisma.invitation.findFirst({
			where: { organizationId, email: { equals: email, mode: "insensitive" }, status: "pending" },
		});
		const mayUpdate =
			!!existing &&
			(await authorize("invitation", "update", { type: "invitation", id: existing.id }).then(
				() => true,
				() => false,
			));

		// Only an invitation into the organization itself makes them a member of the team
		const canCreateProjects = !columns && (createsProjects ?? true);

		const { invitation, grantId } = await prisma.$transaction(async (tx) => {
			const inv = existing
				? await tx.invitation.update({
						where: { id: existing.id },
						data: {
							expiresAt,
							...(mayUpdate ? { role } : {}),
							...(columns ? {} : { toOrganization: true }),
							...(mayUpdate && !columns ? { canCreateProjects } : {}),
						},
					})
				: await tx.invitation.create({
						data: {
							organizationId,
							email,
							status: "pending",
							role,
							canCreateProjects,
							expiresAt,
							inviterId: user.id,
							toOrganization: !columns,
						},
					});
			const grantId = columns
				? await createInvitationGrant(tx, {
						invitationId: inv.id,
						createdById: user.id,
						role: grantRole ?? suggestedGrantRole(inv),
						...columns,
					})
				: null;
			return { invitation: inv, grantId };
		});

		const org = await prisma.organization.findUniqueOrThrow({
			where: { id: resolved.organizationId },
		});
		await sendInvitationEmail(invitation, org.name, user.name);
		await getOrg(org.slug).refresh();
		/** The access it carries to the target: the key of its role in the access list */
		return { invitationId: invitation.id, grantId };
	},
);

/** Sends the e-mail again and restarts the expiry, also for already expired invitations. */
export const resendInvitation = command(v.string(), async (invitationId) => {
	const { user, member: me } = await authorize("invitation", "update", {
		type: "invitation",
		id: invitationId,
	});
	const invitation = await prisma.invitation.findUniqueOrThrow({
		where: { id: invitationId },
		include: { organization: { select: { name: true, slug: true } } },
	});
	if (invitation.status !== "pending") error(400, "Invitation is not pending");
	if (!canInviteAs(me.role, invitation.role)) error(403, "Not allowed");

	await prisma.invitation.update({
		where: { id: invitationId },
		data: { expiresAt: new Date(Date.now() + INVITATION_TTL_MS) },
	});
	await sendInvitationEmail(invitation, invitation.organization.name, user.name);
	await getOrg(invitation.organization.slug).refresh();
});
