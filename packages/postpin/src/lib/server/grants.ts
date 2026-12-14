import { isOrgWide } from "#lib/roles.ts";
import type { Prisma } from "@postpin-io/shared/db";
import type { Role } from "@postpin-io/shared/db/enums";

type Tx = Prisma.TransactionClient;

/** Exactly one of project, timeline or export */
export type GrantTargetColumns =
	| { projectId: string; timelineId?: never; exportId?: never }
	| { timelineId: string; projectId?: never; exportId?: never }
	| { exportId: string; projectId?: never; timelineId?: never };

/**
 * Creates a grant, keeping grants minimal: a project grant replaces the timeline and export grants
 * inside it, a timeline grant the export grants inside it. A grant that a wider one already covers
 * is skipped. Idempotent.
 */
export async function createGrant(
	tx: Tx,
	g: { memberId: string; createdById: string | null } & GrantTargetColumns,
) {
	const { memberId, createdById } = g;
	if (g.projectId) {
		await tx.memberGrant.deleteMany({
			where: {
				memberId,
				OR: [
					{ timeline: { projectId: g.projectId } },
					{ export: { timeline: { projectId: g.projectId } } },
				],
			},
		});
		await tx.memberGrant.upsert({
			where: { memberId_projectId: { memberId, projectId: g.projectId } },
			create: { memberId, projectId: g.projectId, createdById },
			update: {},
		});
		return;
	}
	if (g.timelineId) {
		const timeline = await tx.timeline.findUniqueOrThrow({
			where: { id: g.timelineId },
			select: { projectId: true },
		});
		const covered = await tx.memberGrant.count({
			where: { memberId, projectId: timeline.projectId },
		});
		if (covered) return;
		await tx.memberGrant.deleteMany({ where: { memberId, export: { timelineId: g.timelineId } } });
		await tx.memberGrant.upsert({
			where: { memberId_timelineId: { memberId, timelineId: g.timelineId } },
			create: { memberId, timelineId: g.timelineId, createdById },
			update: {},
		});
		return;
	}
	const exp = await tx.export.findUniqueOrThrow({
		where: { id: g.exportId },
		select: { timelineId: true, timeline: { select: { projectId: true } } },
	});
	const covered = await tx.memberGrant.count({
		where: {
			memberId,
			OR: [{ projectId: exp.timeline.projectId }, { timelineId: exp.timelineId }],
		},
	});
	if (covered) return;
	await tx.memberGrant.upsert({
		where: { memberId_exportId: { memberId, exportId: g.exportId! } },
		create: { memberId, exportId: g.exportId!, createdById },
		update: {},
	});
}

/**
 * The same for someone invited by e-mail who hasn't joined yet: access waiting for them, member
 * grants once they accept. The new grant goes in before the ones it covers are deleted: a trigger
 * cancels an invitation that loses its last grant.
 */
export async function createInvitationGrant(
	tx: Tx,
	g: { invitationId: string; createdById: string | null } & GrantTargetColumns,
) {
	const { invitationId, createdById } = g;
	if (g.projectId) {
		await tx.invitationGrant.upsert({
			where: { invitationId_projectId: { invitationId, projectId: g.projectId } },
			create: { invitationId, projectId: g.projectId, createdById },
			update: {},
		});
		await tx.invitationGrant.deleteMany({
			where: {
				invitationId,
				OR: [
					{ timeline: { projectId: g.projectId } },
					{ export: { timeline: { projectId: g.projectId } } },
				],
			},
		});
		return;
	}
	if (g.timelineId) {
		const timeline = await tx.timeline.findUniqueOrThrow({
			where: { id: g.timelineId },
			select: { projectId: true },
		});
		if (await tx.invitationGrant.count({ where: { invitationId, projectId: timeline.projectId } }))
			return;
		await tx.invitationGrant.upsert({
			where: { invitationId_timelineId: { invitationId, timelineId: g.timelineId } },
			create: { invitationId, timelineId: g.timelineId, createdById },
			update: {},
		});
		await tx.invitationGrant.deleteMany({
			where: { invitationId, export: { timelineId: g.timelineId } },
		});
		return;
	}
	const exp = await tx.export.findUniqueOrThrow({
		where: { id: g.exportId },
		select: { timelineId: true, timeline: { select: { projectId: true } } },
	});
	const covered = await tx.invitationGrant.count({
		where: {
			invitationId,
			OR: [{ projectId: exp.timeline.projectId }, { timelineId: exp.timelineId }],
		},
	});
	if (covered) return;
	await tx.invitationGrant.upsert({
		where: { invitationId_exportId: { invitationId, exportId: g.exportId! } },
		create: { invitationId, exportId: g.exportId!, createdById },
		update: {},
	});
}

/** A project, timeline or export someone gets on joining, and who gave it to them */
export type JoinGrant = {
	projectId: string | null;
	timelineId: string | null;
	exportId: string | null;
	createdById: string | null;
};

/**
 * Makes the user a member of the org (an existing member keeps their role) and gives them the
 * grants: an invite link's project or timeline, or what was given to an e-mail invitation while
 * it was pending. Used by e-mail invitations and invite links.
 */
export async function joinWithAccess(
	tx: Tx,
	join: { organizationId: string; userId: string; role: Role; grants: JoinGrant[] },
) {
	const member = await tx.member.upsert({
		where: { organizationId_userId: { organizationId: join.organizationId, userId: join.userId } },
		create: { organizationId: join.organizationId, userId: join.userId, role: join.role },
		update: {},
	});

	if (!isOrgWide(member.role)) {
		for (const g of join.grants) {
			const base = { memberId: member.id, createdById: g.createdById };
			if (g.projectId) await createGrant(tx, { ...base, projectId: g.projectId });
			else if (g.timelineId) await createGrant(tx, { ...base, timelineId: g.timelineId });
			else if (g.exportId) await createGrant(tx, { ...base, exportId: g.exportId });
		}
	}
	return member;
}
