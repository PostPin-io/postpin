import {
	accessAt,
	byAccessGroup,
	byRoleThenName,
	type Access,
	type AccessPlace,
} from "#lib/access.ts";
import { can, canInviteAs, GRANT_ROLES, isOrgWide, suggestedGrantRole } from "#lib/roles.ts";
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
import { Prisma, OrgRole, type GrantRole } from "@postpin-io/shared/db";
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
 * (their access waits on the invitation, without another e-mail), with a role for what they may do
 * there (default: Editor for who may start projects, otherwise Reviewer). Returns the grant (null:
 * they had it already, its role unchanged).
 */
export const addGrant = command(
	v.object({
		person: PersonRef,
		target: GrantTarget,
		role: v.optional(v.picklist(GRANT_ROLES)),
	}),
	async ({ person, target, role }) => {
		const { user, target: resolved } = await authorize("grant", "create", target);
		const wider = widerThan(target, resolved);
		let canCreateProjects: boolean;

		if (person.type === "member") {
			const grantee = await prisma.member.findUnique({ where: { id: person.id } });
			// one must only create grants for members of the same organization
			if (!grantee || grantee.organizationId !== resolved.organizationId) error(404, "Not found");
			// org-wide roles don't need grants, they already have access to everything
			if (isOrgWide(grantee.role)) error(400, "Admins and owners already see everything");
			canCreateProjects = grantee.canCreateProjects;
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
			canCreateProjects = invitation.canCreateProjects;
			if (
				wider.length &&
				(await prisma.invitationGrant.findFirst({ where: { invitationId: person.id, OR: wider } }))
			) {
				error(400, `They already get the ${target.type}'s project or timeline`);
			}
		}

		try {
			// Both also remove the grants inside that a wider new one makes redundant
			const grantId = await prisma.$transaction(async (tx) => {
				const base = {
					createdById: user.id,
					role: role ?? suggestedGrantRole({ canCreateProjects }),
					...columnsOf(target),
				};
				return person.type === "member"
					? await createGrant(tx, { memberId: person.id, ...base })
					: await createInvitationGrant(tx, { invitationId: person.id, ...base });
			});
			return { grantId };
		} catch (err) {
			if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002")
				return { grantId: null }; // already granted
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
 * May the user take back this grant of a pending invitation? Same rule as removeGrant: a member
 * only what they gave, on something they have a grant on; admins everything. 404 where they can't
 * see it.
 */
async function authorizeInvitationGrantRemoval(grantId: string) {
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
	const { user, member, grant: mine } = await authorize("grant", "create", target);
	if (!can(member.role, "grant", "delete", { isOwn: grant.createdById === user.id, grant: mine }))
		error(403, "Not allowed");
}

/**
 * Takes back access given to a pending invitation. Its last one gone, an invitation sent for a
 * project, timeline or export is canceled (database trigger).
 */
export const removeInvitationGrant = command(v.string(), async (grantId) => {
	await authorizeInvitationGrantRemoval(grantId);
	await prisma.invitationGrant.delete({ where: { id: grantId } });
});

/** A grant of a member or of a pending invitation */
const GrantRef = v.object({
	type: v.picklist(["member", "invitation"]),
	id: v.string(),
});

/**
 * Takes back several grants at once: "Remove access to all N items" in the access list. Each one is
 * checked like removeGrant and removeInvitationGrant, all of them before any goes: if one may not
 * be removed, none is.
 */
export const removeGrants = command(
	v.pipe(v.array(GrantRef), v.minLength(1), v.maxLength(200)),
	async (refs) => {
		const unique = [...new Map(refs.map((r) => [`${r.type}:${r.id}`, r])).values()];
		for (const ref of unique) {
			if (ref.type === "member") await authorize("grant", "delete", { type: "grant", id: ref.id });
			else await authorizeInvitationGrantRemoval(ref.id);
		}
		const memberGrants = unique.filter((r) => r.type === "member").map((r) => r.id);
		const invitationGrants = unique.filter((r) => r.type === "invitation").map((r) => r.id);
		await prisma.$transaction(async (tx) => {
			const members = await tx.member.findMany({
				where: { memberGrants: { some: { id: { in: memberGrants } } } },
			});
			await tx.memberGrant.deleteMany({ where: { id: { in: memberGrants } } });
			// The trigger cancels an invitation that loses its last grant, as with one at a time
			await tx.invitationGrant.deleteMany({ where: { id: { in: invitationGrants } } });
			// Links and invitations they handed out for what they no longer see stop working
			for (const member of members) await revokeInvitesOutsideGrants(tx, member);
		});
	},
);

/**
 * Changes what someone may do through one of their grants. Same right as taking it back: managers
 * what they gave, admins all.
 */
export const setGrantRole = command(
	v.object({ grant: GrantRef, role: v.picklist(GRANT_ROLES) }),
	async ({ grant, role }) => {
		if (grant.type === "member") {
			await authorize("grant", "delete", { type: "grant", id: grant.id });
			await prisma.memberGrant.update({ where: { id: grant.id }, data: { role } });
		} else {
			await authorizeInvitationGrantRemoval(grant.id);
			await prisma.invitationGrant.update({ where: { id: grant.id }, data: { role } });
		}
	},
);

/** A grant on a whole project or timeline, with whose it is: what limitGrant splits up */
type WholeGrant = {
	ref: v.InferOutput<typeof GrantRef>;
	/** The member or invitation it belongs to */
	holderId: string;
	role: GrantRole;
	createdById: string | null;
	projectId: string | null;
	timelineId: string | null;
};

/**
 * Loads a grant on a whole project or timeline to split it up, if the user may change it: same
 * right as taking it back (removeGrant). An export has nothing inside, 400.
 */
async function loadWholeGrant(ref: v.InferOutput<typeof GrantRef>): Promise<WholeGrant> {
	const select = {
		role: true,
		createdById: true,
		projectId: true,
		timelineId: true,
		exportId: true,
	} as const;
	let grant: Prisma.MemberGrantGetPayload<{ select: typeof select }> & { holderId: string };
	if (ref.type === "member") {
		await authorize("grant", "delete", { type: "grant", id: ref.id });
		const g = await prisma.memberGrant.findUniqueOrThrow({
			where: { id: ref.id },
			select: { ...select, memberId: true },
		});
		grant = { ...g, holderId: g.memberId };
	} else {
		await authorizeInvitationGrantRemoval(ref.id);
		const g = await prisma.invitationGrant.findUniqueOrThrow({
			where: { id: ref.id },
			select: { ...select, invitationId: true },
		});
		grant = { ...g, holderId: g.invitationId };
	}
	if (grant.exportId) error(400, "An export has nothing inside to keep");
	return {
		ref,
		holderId: grant.holderId,
		role: grant.role,
		createdById: grant.createdById,
		projectId: grant.projectId,
		timelineId: grant.timelineId,
	};
}

/** A timeline or export inside a whole grant that is kept when it's split, with its own role */
const KeptPlace = v.object({
	type: v.picklist(["timeline", "export"]),
	id: v.string(),
	role: v.picklist(GRANT_ROLES),
});
type KeptPlace = v.InferOutput<typeof KeptPlace>;

/**
 * Replaces a grant on a whole project or timeline by grants on the places inside it. The ones of
 * who gave the whole grant: who may manage it then may manage them. Nothing inside: the access is
 * gone. The new grants go in before the old one is deleted: a trigger cancels an invitation that
 * loses its last grant.
 */
async function replaceWholeGrant(tx: Prisma.TransactionClient, g: WholeGrant, places: KeptPlace[]) {
	const rows = places.map((p) => ({
		role: p.role,
		createdById: g.createdById,
		...(p.type === "timeline" ? { timelineId: p.id } : { exportId: p.id }),
	}));
	if (g.ref.type === "member") {
		await tx.memberGrant.createMany({
			data: rows.map((r) => ({ memberId: g.holderId, ...r })),
			skipDuplicates: true,
		});
		await tx.memberGrant.delete({ where: { id: g.ref.id } });
		// Links and invitations they handed out for what they no longer see stop working
		const member = await tx.member.findUniqueOrThrow({ where: { id: g.holderId } });
		await revokeInvitesOutsideGrants(tx, member);
	} else {
		await tx.invitationGrant.createMany({
			data: rows.map((r) => ({ invitationId: g.holderId, ...r })),
			skipDuplicates: true,
		});
		await tx.invitationGrant.delete({ where: { id: g.ref.id } });
	}
}

/**
 * What a whole grant can be limited to (limitGrant): the timelines of its project, or the exports
 * of its timeline (newest first, like the export list). Same right as changing the grant.
 */
export const getGrantPlaces = query(GrantRef, async (ref) => {
	const grant = await loadWholeGrant(ref);
	if (grant.projectId) {
		const project = await prisma.project.findUniqueOrThrow({
			where: { id: grant.projectId },
			select: { name: true, timelines: { select: { id: true, name: true } } },
		});
		return {
			type: "project" as const,
			name: project.name,
			role: grant.role,
			items: project.timelines
				.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
				.map((t) => ({ type: "timeline" as const, ...t })),
		};
	}
	const timeline = await prisma.timeline.findUniqueOrThrow({
		where: { id: grant.timelineId! },
		select: {
			name: true,
			exports: { select: { id: true, name: true }, orderBy: { createdAt: "desc" } },
		},
	});
	return {
		type: "timeline" as const,
		name: timeline.name,
		role: grant.role,
		items: timeline.exports.map((e) => ({ type: "export" as const, ...e })),
	};
});

/**
 * Limits access to a whole project (or timeline) to some timelines (or exports) in it, each with
 * its own role: the grant is split into theirs. What is added to the project or timeline later
 * stays closed to them then. Same right as changing the grant (setGrantRole).
 */
export const limitGrant = command(
	v.object({ grant: GrantRef, keep: v.pipe(v.array(KeptPlace), v.maxLength(500)) }),
	async ({ grant: ref, keep }) => {
		const grant = await loadWholeGrant(ref);
		const timelineIds = keep.filter((p) => p.type === "timeline").map((p) => p.id);
		const exportIds = keep.filter((p) => p.type === "export").map((p) => p.id);
		await prisma.$transaction(async (tx) => {
			// Only what lies inside the grant
			const [timelines, exports] = await Promise.all([
				grant.projectId
					? tx.timeline.count({ where: { id: { in: timelineIds }, projectId: grant.projectId } })
					: 0,
				tx.export.findMany({
					where: {
						id: { in: exportIds },
						...(grant.projectId
							? { timeline: { projectId: grant.projectId } }
							: { timelineId: grant.timelineId! }),
					},
					select: { id: true, timelineId: true },
				}),
			]);
			if (timelines !== new Set(timelineIds).size || exports.length !== new Set(exportIds).size)
				error(400, `Keep only what lies inside the ${grant.projectId ? "project" : "timeline"}`);
			// An export of a timeline that is kept as a whole needs no grant of its own
			const covered = new Set(
				exports.filter((e) => timelineIds.includes(e.timelineId)).map((e) => e.id),
			);
			await replaceWholeGrant(
				tx,
				grant,
				keep.filter((p) => !covered.has(p.id)),
			);
		});
	},
);

/**
 * Takes one timeline or export out of someone's access to its whole project or timeline, or gives
 * them another role there (`role`; null: no access there). The grant is split into the places
 * around it, at its role: the other timelines of the project (and on an export the other exports
 * of its timeline). What is added later stays closed to them then. Same right as changing the grant.
 */
export const exceptFromGrant = command(
	v.object({
		grant: GrantRef,
		place: v.object({ type: v.picklist(["timeline", "export"]), id: v.string() }),
		role: v.nullable(v.picklist(GRANT_ROLES)),
	}),
	async ({ grant: ref, place, role }) => {
		const grant = await loadWholeGrant(ref);
		const outside = () =>
			error(400, `It doesn't lie inside the ${grant.projectId ? "project" : "timeline"}`);
		await prisma.$transaction(async (tx) => {
			const places: KeptPlace[] = [];
			const otherTimelines = async (projectId: string, except: string) =>
				(
					await tx.timeline.findMany({
						where: { projectId, id: { not: except } },
						select: { id: true },
					})
				).map((t): KeptPlace => ({ type: "timeline", id: t.id, role: grant.role }));

			if (place.type === "timeline") {
				const timeline = await tx.timeline.findUnique({
					where: { id: place.id },
					select: { projectId: true },
				});
				if (!grant.projectId || timeline?.projectId !== grant.projectId) outside();
				places.push(...(await otherTimelines(grant.projectId!, place.id)));
			} else {
				const exp = await tx.export.findUnique({
					where: { id: place.id },
					select: { timelineId: true, timeline: { select: { projectId: true } } },
				});
				if (!exp) outside();
				if (grant.projectId) {
					if (exp!.timeline.projectId !== grant.projectId) outside();
					places.push(...(await otherTimelines(grant.projectId, exp!.timelineId)));
				} else if (exp!.timelineId !== grant.timelineId) outside();
				const otherExports = await tx.export.findMany({
					where: { timelineId: exp!.timelineId, id: { not: place.id } },
					select: { id: true },
				});
				places.push(
					...otherExports.map((e): KeptPlace => ({ type: "export", id: e.id, role: grant.role })),
				);
			}
			if (role) places.push({ ...place, role });
			await replaceWholeGrant(tx, grant, places);
		});
	},
);

/** A grant inside the project in question, of a member or an invitation */
const grantRow = {
	id: true,
	role: true,
	projectId: true,
	timelineId: true,
	exportId: true,
	createdById: true,
	timeline: { select: { projectId: true, name: true } },
	export: {
		select: {
			timelineId: true,
			name: true,
			timeline: { select: { projectId: true, name: true } },
		},
	},
} as const;
type Grant = Prisma.MemberGrantGetPayload<{ select: typeof grantRow }>;

/**
 * One timeline or export inside the place that was shared with someone on its own, while the place
 * itself wasn't: an item of "3 items". `path` leads there from the place ("Trailer › V3").
 */
export type AccessItem = {
	grantId: string;
	role: GrantRole;
	type: "timeline" | "export";
	timelineId: string;
	exportId: string | null;
	path: string[];
	/** We may take it back (and change its role) */
	canRemove: boolean;
};

/**
 * Where an inherited access comes from: the project or timeline above, with the grant on it.
 * canOpen: its access list may be opened, to change it there
 */
export type AccessOrigin = {
	type: "project" | "timeline";
	id: string;
	name: string;
	canOpen: boolean;
};

/** How someone can open the place, as the dialog shows it (Access in access.ts) */
export type AccessView =
	| { kind: "orgWide" }
	| { kind: "direct"; grantId: string; role: GrantRole; canRemove: boolean }
	| {
			kind: "viaProject" | "viaTimeline";
			grantId: string;
			role: GrantRole;
			from: AccessOrigin;
			/**
			 * We may take this place out of the grant above, or give it another role here
			 * (exceptFromGrant): same right as changing that grant
			 */
			canEdit: boolean;
			/** The places they keep when it's taken out: the other timelines (and exports) in it */
			rest: number;
	  }
	| { kind: "partial"; items: AccessItem[] };

/**
 * The access list of a project, timeline or export: everyone in the organization who can open it
 * or something in it, with how (`AccessView`), and who could be added. Members, and people invited
 * by e-mail who haven't joined yet (also expired invitations, until they're renewed or revoked):
 * they can be given access before they join. Same right as adding people: owners and admins
 * everywhere, members where they have a grant.
 */
export const getTargetAccess = query(GrantTarget, async (target) => {
	const {
		user,
		member: me,
		target: resolved,
		grant: myGrant,
	} = await authorize("grant", "create", target);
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

	const [members, invitations, project, timeline, scope] = await Promise.all([
		prisma.member.findMany({
			where: { organizationId },
			select: {
				id: true,
				role: true,
				canCreateProjects: true,
				userId: true,
				user: { select: { name: true, email: true, image: true } },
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
				canCreateProjects: true,
				expiresAt: true,
				inviterId: true,
				// All of them: the first one is what it was sent for, managing it is checked there
				grants: { select: grantRow, orderBy: { createdAt: "asc" } },
			},
		}),
		prisma.project.findUniqueOrThrow({ where: { id: projectId }, select: { name: true } }),
		timelineId
			? prisma.timeline.findUniqueOrThrow({ where: { id: timelineId }, select: { name: true } })
			: null,
		grantScope(me),
	]);
	// What someone keeps when this place is taken out of their access to the whole project or
	// timeline: the other timelines of the project, on an export the other exports of its timeline
	const [otherTimelines, otherExports] = await Promise.all([
		timelineId ? prisma.timeline.count({ where: { projectId, id: { not: timelineId } } }) : 0,
		target.type === "export"
			? prisma.export.count({ where: { timelineId: timelineId!, id: { not: target.id } } })
			: 0,
	]);

	/** Whether we may take back (or change) a grant here or inside: what we gave, admins all */
	const mayRemove = (grant: { createdById: string | null }) =>
		// Our grant at the target (authorize() above) covers everything inside it too
		can(me.role, "grant", "delete", { isOwn: grant.createdById === user.id, grant: myGrant });
	const mayGrantOn = (timeline?: string | null) =>
		can(me.role, "grant", "create", { grant: scope.covers(projectId, timeline) });
	/** The same for a grant further up, on the whole project or timeline: our grant there counts */
	const mayChangeAbove = (grant: { createdById: string | null }, timeline?: string | null) =>
		can(me.role, "grant", "delete", {
			isOwn: grant.createdById === user.id,
			grant: scope.covers(projectId, timeline),
		});

	function view(access: Access<Grant> | null): AccessView | null {
		if (!access) return null;
		switch (access.kind) {
			case "orgWide":
				return access;
			case "direct":
				return {
					kind: "direct",
					grantId: access.grant.id,
					role: access.grant.role,
					canRemove: mayRemove(access.grant),
				};
			case "viaProject":
				return {
					kind: "viaProject",
					grantId: access.grant.id,
					role: access.grant.role,
					from: { type: "project", id: projectId, name: project.name, canOpen: mayGrantOn() },
					canEdit: mayChangeAbove(access.grant),
					rest: otherTimelines + otherExports,
				};
			case "viaTimeline":
				return {
					kind: "viaTimeline",
					grantId: access.grant.id,
					role: access.grant.role,
					from: {
						type: "timeline",
						id: timelineId!,
						name: timeline!.name,
						canOpen: mayGrantOn(timelineId),
					},
					canEdit: mayChangeAbove(access.grant, timelineId),
					rest: otherExports,
				};
			case "partial":
				return {
					kind: "partial",
					items: access.grants
						.map((g): AccessItem => ({
							grantId: g.id,
							role: g.role,
							type: g.exportId ? "export" : "timeline",
							timelineId: g.timelineId ?? g.export!.timelineId,
							exportId: g.exportId,
							// Relative to the place: on a timeline only the export's name
							path: g.export
								? place.type === "project"
									? [g.export.timeline.name, g.export.name]
									: [g.export.name]
								: [g.timeline!.name],
							canRemove: mayRemove(g),
						}))
						.sort((a, b) => a.path.join(" › ").localeCompare(b.path.join(" › "))),
				};
		}
	}

	const people = members.map((m) => ({
		ref: { type: "member" as const, id: m.id },
		/** Members only: the person to add, for the commands that take a member id */
		memberId: m.id as string | null,
		name: m.user.name,
		email: m.user.email,
		image: m.user.image,
		role: m.role,
		/** On the team: preselects Editor when they're added (suggestedGrantRole) */
		canCreateProjects: m.canCreateProjects,
		/** The color they're known by (user-color.ts) */
		hue: userHue(m.userId) as number | null,
		isYou: m.userId === user.id,
		/** Invited by e-mail, not joined yet */
		pending: null as { expired: boolean; canResend: boolean } | null,
		access: view(accessAt(place, m.role, m.memberGrants)),
	}));

	const now = new Date();
	const memberEmails = new Set(members.map((m) => m.user.email.toLowerCase()));
	const pending = invitations
		// Joined another way in the meantime: they're listed as members
		.filter((i) => !memberEmails.has(i.email.toLowerCase()))
		.map((i) => {
			const first = i.grants[0];
			const sentFor = first && {
				projectId: first.projectId ?? first.timeline?.projectId ?? first.export!.timeline.projectId,
				timelineId: first.timelineId ?? first.export?.timelineId ?? null,
			};
			// Same rule as resendInvitation: checked where it was sent for (authorize())
			const grant = sentFor
				? scope.covers(sentFor.projectId, sentFor.timelineId, first.exportId)
				: null;
			// Only the grants in this project matter for the access here
			const inHere = i.grants.filter(
				(g) => (g.projectId ?? g.timeline?.projectId ?? g.export?.timeline.projectId) === projectId,
			);
			return {
				ref: { type: "invitation" as const, id: i.id },
				memberId: null as string | null,
				name: i.email,
				email: i.email,
				image: null as string | null,
				role: i.role,
				canCreateProjects: i.canCreateProjects,
				// No account yet: their color comes with it
				hue: null as number | null,
				isYou: false,
				pending: {
					expired: i.expiresAt <= now,
					canResend:
						can(me.role, "invitation", "update", { isOwn: i.inviterId === user.id, grant }) &&
						canInviteAs(me.role, i.role),
				},
				access: view(accessAt(place, i.role, inHere)),
			};
		});

	const everyone = [...people, ...pending];
	type Person = (typeof everyone)[number];
	return {
		/** The project and timeline it lies in, for "via project" and the items inside */
		projectId,
		timelineId,
		/**
		 * Everyone who can open it or something in it, in the order of the list: access to the
		 * whole thing, then only to some items inside, then invitations
		 */
		people: everyone
			.filter((p): p is Person & { access: AccessView } => p.access !== null)
			.sort(byAccessGroup),
		/**
		 * Who can be given access here: nobody with access to it or to something in it (that is
		 * widened in their own row only), and no owners and admins (they see everything anyway).
		 * Members first, invitations for other places after them.
		 */
		candidates: everyone
			.filter((p) => p.access === null)
			.sort((a, b) => Number(!!a.pending) - Number(!!b.pending) || byRoleThenName(a, b)),
	};
});

/** One grant of a member in their access overview */
export type MemberGrant = {
	id: string;
	role: GrantRole;
	/** We may change its role and take it back (same rule for both) */
	canEdit: boolean;
};

/** An export shared with them on its own */
export type MemberAccessExport = { id: string; name: string; grant: MemberGrant };

/**
 * A timeline in their access overview: shared as a whole (grant), or only the way to exports of
 * it shared on their own
 */
export type MemberAccessTimeline = {
	id: string;
	name: string;
	grant: MemberGrant | null;
	exports: MemberAccessExport[];
};

/**
 * A project in their access overview: shared as a whole (grant), or only the way to timelines and
 * exports inside it shared on their own
 */
export type MemberAccessProject = {
	id: string;
	name: string;
	grant: MemberGrant | null;
	timelines: MemberAccessTimeline[];
};

const byName = (a: { name: string }, b: { name: string }) =>
	a.name.localeCompare(b.name, undefined, { numeric: true });

/**
 * The access overview of a member on the members page: every project, timeline and export shared
 * with them, as a tree by project, with the role of each grant. Who isn't an owner or admin sees
 * only grants inside what they can open themselves.
 */
export const getMemberGrants = query(v.string(), async (memberId) => {
	const grantee = await prisma.member.findUnique({
		where: { id: memberId },
		select: {
			organizationId: true,
			role: true,
			canCreateProjects: true,
			user: { select: { id: true, name: true, image: true } },
		},
	});
	if (!grantee) error(404, "Not found");

	const me = await requireOrgRole(grantee.organizationId, OrgRole.MEMBER); // 404 if not in that org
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
	});

	const projects = new Map<string, MemberAccessProject>();
	const projectNode = (p: { id: string; name: string }) => {
		let node = projects.get(p.id);
		if (!node) projects.set(p.id, (node = { ...p, grant: null, timelines: [] }));
		return node;
	};
	const timelineNode = (
		project: MemberAccessProject,
		t: { id: string; name: string },
	): MemberAccessTimeline => {
		let node = project.timelines.find((x) => x.id === t.id);
		if (!node) project.timelines.push((node = { ...t, grant: null, exports: [] }));
		return node;
	};

	for (const g of grants) {
		const timeline = g.timeline ?? g.export?.timeline ?? null;
		const projectId = g.project?.id ?? timeline!.project.id;
		const grant: MemberGrant = {
			id: g.id,
			role: g.role,
			canEdit: can(me.role, "grant", "delete", {
				isOwn: g.createdById === user!.id,
				grant: scope.covers(projectId, timeline?.id, g.export?.id),
			}),
		};
		if (g.project) {
			projectNode(g.project).grant = grant;
			continue;
		}
		const tl = timelineNode(projectNode(timeline!.project), timeline!);
		if (g.export) tl.exports.push({ id: g.export.id, name: g.export.name, grant });
		else tl.grant = grant;
	}

	const tree = [...projects.values()].sort(byName);
	for (const p of tree) {
		p.timelines.sort(byName);
		for (const t of p.timelines) t.exports.sort(byName);
	}

	return {
		member: {
			name: grantee.user.name,
			image: grantee.user.image,
			hue: userHue(grantee.user.id),
			role: grantee.role,
			canCreateProjects: grantee.canCreateProjects,
		},
		projects: tree,
	};
});
