import { accessAt, byRoleThenName, type Access, type AccessPlace } from "#lib/access.ts";
import { can, canInviteAs, isOrgWide } from "#lib/roles.ts";
import { userHue } from "#lib/user-color.ts";
import { prisma } from "#lib/server/database.ts";
import { createGrant, createInvitationGrant } from "#lib/server/grants.ts";
import { revokeInvitesOutsideGrants } from "#lib/server/invite-links.ts";
import {
	accessibleExports,
	accessibleProjects,
	accessibleTimelines,
	authorize,
	grantScope,
	requireOrgRole,
} from "#lib/server/org-access.ts";
import { command, getRequestEvent, query } from "$app/server";
import { Prisma, Role } from "@postpin-io/shared/db";
import { error } from "@sveltejs/kit";
import * as v from "valibot";

const GrantTarget = v.variant("type", [
	v.object({ type: v.literal("project"), id: v.string() }),
	v.object({ type: v.literal("timeline"), id: v.string() }),
	v.object({ type: v.literal("export"), id: v.string() }),
]);
type GrantTarget = v.InferOutput<typeof GrantTarget>;

/** Someone in the organization: a member, or someone invited by e-mail who hasn't joined yet */
const PersonRef = v.variant("type", [
	v.object({ type: v.literal("member"), id: v.string() }),
	v.object({ type: v.literal("invitation"), id: v.string() }),
]);

const columnsOf = (target: GrantTarget) =>
	target.type === "project"
		? { projectId: target.id }
		: target.type === "timeline"
			? { timelineId: target.id }
			: { exportId: target.id };

/** Grants on the project or timeline above the target: they cover it already */
function widerThan(
	target: GrantTarget,
	resolved: { projectId: string | null; timelineId: string | null },
) {
	if (target.type === "project") return [];
	if (target.type === "timeline") return [{ projectId: resolved.projectId! }];
	return [{ projectId: resolved.projectId! }, { timelineId: resolved.timelineId! }];
}

/**
 * Gives a member access to a project, timeline or export, or someone invited who hasn't joined yet
 * (their access waits on the invitation, without another e-mail).
 */
export const addGrant = command(
	v.object({ person: PersonRef, target: GrantTarget }),
	async ({ person, target }) => {
		const { user, target: resolved } = await authorize("grant", "create", target);
		const wider = widerThan(target, resolved);

		if (person.type === "member") {
			const grantee = await prisma.member.findUnique({ where: { id: person.id } });
			// one must only create grants for members of the same organization
			if (!grantee || grantee.organizationId !== resolved.organizationId) error(404, "Not found");
			// org-wide roles don't need grants, they already have access to everything
			if (isOrgWide(grantee.role)) error(400, "Admins and owners already see everything");
			if (
				wider.length &&
				(await prisma.memberGrant.findFirst({ where: { memberId: person.id, OR: wider } }))
			) {
				error(400, `Grantee already has access to the ${target.type}'s project or timeline`);
			}
		} else {
			const invitation = await prisma.invitation.findUnique({ where: { id: person.id } });
			if (
				!invitation ||
				invitation.organizationId !== resolved.organizationId ||
				invitation.status !== "pending"
			) {
				error(404, "Not found");
			}
			if (isOrgWide(invitation.role)) error(400, "Admins and owners already see everything");
			if (
				wider.length &&
				(await prisma.invitationGrant.findFirst({ where: { invitationId: person.id, OR: wider } }))
			) {
				error(400, `They already get the ${target.type}'s project or timeline`);
			}
		}

		try {
			// Both also remove the grants inside that a wider new one makes redundant
			await prisma.$transaction(async (tx) => {
				const base = { createdById: user.id, ...columnsOf(target) };
				if (person.type === "member") await createGrant(tx, { memberId: person.id, ...base });
				else await createInvitationGrant(tx, { invitationId: person.id, ...base });
			});
		} catch (err) {
			if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") return; // already granted
			throw err;
		}
	},
);
export const removeGrant = command(v.string(), async (grantId) => {
	await authorize("grant", "delete", { type: "grant", id: grantId });
	await prisma.$transaction(async (tx) => {
		const { member } = await tx.memberGrant.delete({
			where: { id: grantId },
			select: { member: true },
		});
		// Links and invitations they handed out for what they no longer see stop working
		await revokeInvitesOutsideGrants(tx, member);
	});
});

/**
 * Takes back access given to a pending invitation. Same rule as removeGrant: a member only what
 * they gave, on something they have a grant on; admins everything. Its last one gone, an invitation
 * sent for a project, timeline or export is canceled (database trigger).
 */
export const removeInvitationGrant = command(v.string(), async (grantId) => {
	const grant = await prisma.invitationGrant.findUnique({
		where: { id: grantId },
		select: { projectId: true, timelineId: true, exportId: true, createdById: true },
	});
	if (!grant) error(404, "Not found");
	const target: GrantTarget = grant.projectId
		? { type: "project", id: grant.projectId }
		: grant.timelineId
			? { type: "timeline", id: grant.timelineId }
			: { type: "export", id: grant.exportId! };
	// 404 where they can't see it, then the own-only rule like for member grants
	const { user, member } = await authorize("grant", "create", target);
	if (
		!can(member.role, "grant", "delete", { isOwn: grant.createdById === user.id, hasGrant: true })
	)
		error(403, "Not allowed");
	await prisma.invitationGrant.delete({ where: { id: grantId } });
});

/** A grant inside the project in question, of a member or an invitation */
const grantRow = {
	id: true,
	projectId: true,
	timelineId: true,
	exportId: true,
	createdById: true,
	timeline: { select: { projectId: true, name: true } },
	export: { select: { timelineId: true, name: true, timeline: { select: { projectId: true } } } },
} as const;

/**
 * The access list of a project, timeline or export: everyone in the organization who can open it,
 * with how (`Access`), and who could be added. Members, and people invited by e-mail who haven't
 * joined yet (also expired invitations, until they're renewed or revoked): they can be given
 * access before they join. Same right as adding people: owners and admins everywhere, members
 * where they have a grant.
 */
export const getTargetAccess = query(GrantTarget, async (target) => {
	const { user, member: me, target: resolved } = await authorize("grant", "create", target);
	const { organizationId } = resolved;
	const projectId = resolved.projectId!;
	const timelineId = resolved.timelineId;
	const place: AccessPlace =
		target.type === "project"
			? { type: "project", projectId }
			: target.type === "timeline"
				? { type: "timeline", projectId, timelineId: target.id }
				: { type: "export", projectId, timelineId: timelineId!, exportId: target.id };
	const inProject = {
		OR: [{ projectId }, { timeline: { projectId } }, { export: { timeline: { projectId } } }],
	};

	const [members, invitations, partOf, scope] = await Promise.all([
		prisma.member.findMany({
			where: { organizationId },
			select: {
				id: true,
				role: true,
				userId: true,
				user: { select: { name: true, email: true } },
				// Only the grants in this project matter
				memberGrants: { where: inProject, select: grantRow },
			},
		}),
		prisma.invitation.findMany({
			where: { organizationId, status: "pending" },
			select: {
				id: true,
				email: true,
				role: true,
				expiresAt: true,
				inviterId: true,
				// All of them: the first one is what it was sent for, managing it is checked there
				grants: { select: grantRow, orderBy: { createdAt: "asc" } },
			},
		}),
		// "2 of 5 timelines" on a project, "1 of 3 exports" on a timeline
		place.type === "project"
			? prisma.timeline.count({ where: { projectId } })
			: place.type === "timeline"
				? prisma.export.count({ where: { timelineId: place.timelineId } })
				: 0,
		grantScope(me),
	]);

	/** Whether we may take away the grant that gives them access right here */
	const canRemove = (
		grants: { id: string; createdById: string | null }[],
		access: Access | null,
	) => {
		if (access?.kind !== "direct") return false;
		const grant = grants.find((g) => g.id === access.grantId);
		// hasGrant: true, authorize() above already proved our grant covers this target
		return can(me.role, "grant", "delete", {
			isOwn: grant?.createdById === user.id,
			hasGrant: true,
		});
	};

	const people = members.map((m) => {
		const access = accessAt(place, m.role, m.memberGrants);
		return {
			ref: { type: "member" as const, id: m.id },
			/** Members only: the person to add, for the commands that take a member id */
			memberId: m.id,
			name: m.user.name,
			email: m.user.email,
			role: m.role,
			/** The color they're known by (user-color.ts) */
			hue: userHue(m.userId) as number | null,
			isYou: m.userId === user.id,
			/** Invited by e-mail, not joined yet */
			pending: null as { expired: boolean; canResend: boolean } | null,
			access,
			canRemove: canRemove(m.memberGrants, access),
		};
	});
	people.sort(byRoleThenName);

	const now = new Date();
	const memberEmails = new Set(members.map((m) => m.user.email.toLowerCase()));
	const pending = invitations
		// Joined another way in the meantime: they're listed as members
		.filter((i) => !memberEmails.has(i.email.toLowerCase()))
		.map((i) => {
			const access = accessAt(place, i.role, i.grants);
			const first = i.grants[0];
			const sentFor = first && {
				projectId: first.projectId ?? first.timeline?.projectId ?? first.export!.timeline.projectId,
				timelineId: first.timelineId ?? first.export?.timelineId ?? null,
			};
			// Same rule as resendInvitation: checked where it was sent for (authorize())
			const hasGrant = sentFor
				? scope.covers(sentFor.projectId, sentFor.timelineId, first.exportId)
				: isOrgWide(me.role);
			return {
				ref: { type: "invitation" as const, id: i.id },
				memberId: null,
				name: i.email,
				email: i.email,
				role: i.role,
				// No account yet: their color comes with it
				hue: null,
				isYou: false,
				pending: {
					expired: i.expiresAt <= now,
					canResend:
						can(me.role, "invitation", "update", { isOwn: i.inviterId === user.id, hasGrant }) &&
						canInviteAs(me.role, i.role),
				},
				access,
				canRemove: canRemove(i.grants, access),
			};
		})
		.sort((a, b) => a.email.localeCompare(b.email));

	const everyone = [...people, ...pending];
	return {
		/** The project and timeline it lies in, for "via project" and "via timeline" */
		projectId,
		timelineId,
		/** How many timelines a project has, or exports a timeline: "2 of 5 timelines" */
		partOf,
		withAccess: everyone.filter((p): p is typeof p & { access: Access } => p.access !== null),
		/**
		 * Who can be given access here: everyone else but owners and admins (they see everything
		 * anyway). On a project or timeline also who sees only some of what's inside.
		 */
		candidates: everyone.filter((p) => !p.access || p.access.kind === "partial"),
	};
});

export const getMemberGrants = query(v.string(), async (memberId) => {
	const grantee = await prisma.member.findUnique({
		where: { id: memberId },
		select: { organizationId: true },
	});
	if (!grantee) error(404, "Not found");

	const me = await requireOrgRole(grantee.organizationId, Role.REVIEWER); // 404 if not in that org
	const { user } = getRequestEvent().locals;
	const scope = await grantScope(me);

	const grants = await prisma.memberGrant.findMany({
		where: {
			memberId,
			...(isOrgWide(me.role)
				? {}
				: {
						OR: [
							{ project: accessibleProjects(me) },
							{ timeline: accessibleTimelines(me) },
							{ export: accessibleExports(me) },
						],
					}),
		},
		include: {
			project: { select: { id: true, name: true } },
			timeline: { select: { id: true, name: true, project: { select: { id: true, name: true } } } },
			export: {
				select: {
					id: true,
					name: true,
					timeline: {
						select: { id: true, name: true, project: { select: { id: true, name: true } } },
					},
				},
			},
		},
		orderBy: { createdAt: "asc" },
	});

	return grants.map((g) => {
		const timeline = g.timeline ?? g.export?.timeline;
		const projectId = g.project?.id ?? timeline!.project.id;
		const path = g.project
			? [g.project.name]
			: [timeline!.project.name, timeline!.name, ...(g.export ? [g.export.name] : [])];
		return {
			id: g.id,
			label: path.join(" › "),
			kind: g.project
				? ("project" as const)
				: g.timeline
					? ("timeline" as const)
					: ("export" as const),
			canDelete: can(me.role, "grant", "delete", {
				isOwn: g.createdById === user!.id,
				hasGrant: scope.covers(projectId, timeline?.id, g.export?.id),
			}),
		};
	});
});
