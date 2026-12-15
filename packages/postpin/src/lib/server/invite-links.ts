import { randomBytes } from "node:crypto";
import type { Prisma } from "@postpin-io/shared/db";
import type { OrgRole } from "@postpin-io/shared/db/enums";
import { INVITE_ROLES, canInviteAs, isOrgWide } from "#lib/roles.ts";

type Tx = Prisma.TransactionClient;

export const newInviteToken = () => randomBytes(24).toString("base64url");

/**
 * Takes back what a member handed out and may no longer hand out: their invite links are turned
 * off with a fresh token (a saved copy stays dead even if someone enables the link again), their
 * pending e-mail invitations are canceled.
 *
 * `newRole` null = they left the org: everything. On a demotion: only roles above the new role.
 * Call inside the transaction that removes or demotes the member.
 */
export async function revokeInvitesOf(
	tx: Tx,
	member: { organizationId: string; userId: string },
	newRole: OrgRole | null,
) {
	const roles = newRole ? INVITE_ROLES.filter((r) => !canInviteAs(newRole, r)) : INVITE_ROLES;
	if (roles.length === 0) return;

	await revoke(tx, {
		links: {
			organizationId: member.organizationId,
			createdById: member.userId,
			role: { in: roles },
		},
		invitations: {
			organizationId: member.organizationId,
			inviterId: member.userId,
			role: { in: roles },
		},
	});
}

/**
 * After a grant was removed: takes back what the member handed out for targets they no longer have
 * a grant on. Their invite links there are revoked; the access they gave to pending invitations
 * there is removed (an invitation left without any is canceled, see the invitation_grant trigger).
 * A project needs a project grant (that's what giving access there needs); a timeline is still
 * covered by a grant on its project, an export by a grant on its timeline or project.
 * Org-wide roles need no grants, nothing to do for them.
 */
export async function revokeInvitesOutsideGrants(
	tx: Tx,
	member: { id: string; organizationId: string; userId: string; role: OrgRole },
) {
	if (isOrgWide(member.role)) return;

	const grants = await tx.memberGrant.findMany({
		where: { memberId: member.id },
		select: { projectId: true, timelineId: true, exportId: true },
	});
	const projects = new Set(grants.flatMap((g) => (g.projectId ? [g.projectId] : [])));
	const timelines = new Set(grants.flatMap((g) => (g.timelineId ? [g.timelineId] : [])));
	const exports = new Set(grants.flatMap((g) => (g.exportId ? [g.exportId] : [])));
	const coversTimeline = (timelineId: string, projectId: string) =>
		timelines.has(timelineId) || projects.has(projectId);
	const covered = (t: {
		projectId: string | null;
		timelineId: string | null;
		timeline: { projectId: string } | null;
		exportId?: string | null;
		export?: { timelineId: string; timeline: { projectId: string } } | null;
	}) =>
		t.projectId
			? projects.has(t.projectId)
			: t.timelineId
				? coversTimeline(t.timelineId, t.timeline!.projectId)
				: !!t.exportId &&
					(exports.has(t.exportId) ||
						coversTimeline(t.export!.timelineId, t.export!.timeline.projectId));

	// Filtered here, not in SQL: NOT (… IN …) on nullable target columns would skip rows silently
	const target = {
		projectId: true,
		timelineId: true,
		timeline: { select: { projectId: true } },
	} as const;
	const mine = { organizationId: member.organizationId };
	const [links, invitationGrants] = await Promise.all([
		tx.inviteLink.findMany({
			where: { ...mine, createdById: member.userId },
			select: { id: true, ...target },
		}),
		tx.invitationGrant.findMany({
			where: { createdById: member.userId, invitation: { ...mine, status: "pending" } },
			select: {
				id: true,
				...target,
				exportId: true,
				export: { select: { timelineId: true, timeline: { select: { projectId: true } } } },
			},
		}),
	]);

	await tx.invitationGrant.deleteMany({
		where: { id: { in: invitationGrants.filter((g) => !covered(g)).map((g) => g.id) } },
	});
	await revoke(tx, {
		links: { id: { in: links.filter((l) => !covered(l)).map((l) => l.id) } },
		invitations: { id: { in: [] } },
	});
}

async function revoke(
	tx: Tx,
	where: { links: Prisma.InviteLinkWhereInput; invitations: Prisma.InvitationWhereInput },
) {
	// Disabled links too: someone could enable them again with the old token.
	// One update per link, every link needs its own new token (tokens are unique).
	const links = await tx.inviteLink.findMany({ where: where.links, select: { id: true } });
	for (const { id } of links) {
		await tx.inviteLink.update({
			where: { id },
			data: { enabled: false, token: newInviteToken() },
		});
	}

	await tx.invitation.updateMany({
		where: { ...where.invitations, status: "pending" },
		data: { status: "canceled" },
	});
}
