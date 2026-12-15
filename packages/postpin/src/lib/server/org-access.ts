import { error } from "@sveltejs/kit";
import { getRequestEvent } from "$app/server";
import { prisma } from "#lib/server/database.ts";
import {
	ACTIONS,
	can,
	GRANT_ROLES,
	grantRoleAllows,
	hasRoleOrHigher,
	higherGrantRole,
	isOrgWide,
	type Action,
	type Area,
} from "#lib/roles.ts";
import type { Member, Prisma } from "@postpin-io/shared/db";
import type { GrantRole, OrgRole } from "@postpin-io/shared/db/enums";

/**
 * The object an action is performed on. For `create`, this is the parent:
 * new timeline → project, new marker → export, new project → organization.
 */
// The plugin right has no target: it is checked on the role (orgRoleAllows), not on a resource
export type Target = { type: Exclude<Area, "plugin">; id: string };

/** What `can()` needs to know about a target, loaded from the DB */
export type ResolvedTarget = {
	organizationId: string;
	/** Project the target lives in (null for org-level targets) */
	projectId: string | null;
	/** Timeline the target lives in (null for project- and org-level targets) */
	timelineId: string | null;
	/** Export the target lives in (null above exports) */
	exportId: string | null;
	/** User who created the target, null if unknown or deleted */
	ownerId: string | null;
	/**
	 * A grant on any timeline or export inside the project counts as access.
	 * Needed for project-level things a timeline-only member must still use (categories).
	 */
	anyGrantInProject?: true;
};

// ─── Resolving targets ──────────────────────────────────────────────────────

const exportPath = {
	id: true,
	timelineId: true,
	timeline: { select: { projectId: true, project: { select: { organizationId: true } } } },
} as const;

function fromExport(exp: {
	id: string;
	timelineId: string;
	timeline: { projectId: string; project: { organizationId: string } };
}) {
	return {
		organizationId: exp.timeline.project.organizationId,
		projectId: exp.timeline.projectId,
		timelineId: exp.timelineId,
		exportId: exp.id,
	};
}

/** Member and invitation grants: the project, timeline or export they point at */
const targetPath = {
	projectId: true,
	timelineId: true,
	exportId: true,
	timeline: { select: { projectId: true } },
	export: { select: { timelineId: true, timeline: { select: { projectId: true } } } },
} as const;

function fromTargetColumns(t: {
	projectId: string | null;
	timelineId: string | null;
	exportId: string | null;
	timeline: { projectId: string } | null;
	export: { timelineId: string; timeline: { projectId: string } } | null;
}) {
	return {
		projectId: t.projectId ?? t.timeline?.projectId ?? t.export?.timeline.projectId ?? null,
		timelineId: t.timelineId ?? t.export?.timelineId ?? null,
		exportId: t.exportId,
	};
}

/** One query per target type. Returns null if the target does not exist. */
async function resolveTarget({ type, id }: Target): Promise<ResolvedTarget | null> {
	switch (type) {
		case "organization": {
			const org = await prisma.organization.findUnique({ where: { id }, select: { id: true } });
			return (
				org && {
					organizationId: org.id,
					projectId: null,
					timelineId: null,
					exportId: null,
					ownerId: null,
				}
			);
		}
		case "project": {
			const p = await prisma.project.findUnique({
				where: { id },
				select: { organizationId: true, creatorId: true },
			});
			return (
				p && {
					organizationId: p.organizationId,
					projectId: id,
					timelineId: null,
					exportId: null,
					ownerId: p.creatorId,
				}
			);
		}
		case "timeline": {
			const t = await prisma.timeline.findUnique({
				where: { id },
				select: { projectId: true, project: { select: { organizationId: true } } },
			});
			return (
				t && {
					organizationId: t.project.organizationId,
					projectId: t.projectId,
					timelineId: id,
					exportId: null,
					ownerId: null,
				}
			);
		}
		case "export": {
			const e = await prisma.export.findUnique({ where: { id }, select: exportPath });
			return e && { ...fromExport(e), ownerId: null };
		}
		case "marker": {
			const m = await prisma.marker.findUnique({
				where: { id },
				select: { authorId: true, export: { select: exportPath } },
			});
			return m && { ...fromExport(m.export), ownerId: m.authorId };
		}
		case "shareLink": {
			const s = await prisma.shareLink.findUnique({
				where: { id },
				select: { creatorId: true, export: { select: exportPath } },
			});
			return s && { ...fromExport(s.export), ownerId: s.creatorId };
		}
		case "category": {
			const c = await prisma.category.findUnique({
				where: { id },
				select: {
					createdById: true,
					projectId: true,
					project: { select: { organizationId: true } },
				},
			});
			return (
				c && {
					organizationId: c.project.organizationId,
					projectId: c.projectId,
					timelineId: null,
					exportId: null,
					ownerId: c.createdById,
					anyGrantInProject: true,
				}
			);
		}
		// Belongs to the org, not to a project: only org-wide roles pass a grant check on it.
		// The preset commands ask through the project they are used in instead.
		case "categoryPreset": {
			const p = await prisma.categoryPreset.findUnique({
				where: { id },
				select: { organizationId: true, createdById: true },
			});
			return (
				p && {
					organizationId: p.organizationId,
					projectId: null,
					timelineId: null,
					exportId: null,
					ownerId: p.createdById,
				}
			);
		}
		// Managing an invitation is checked against what it was sent for: its first grant. Without
		// one it is into the organization itself (only org-wide roles pass a grant check there)
		case "invitation": {
			const i = await prisma.invitation.findUnique({
				where: { id },
				select: {
					organizationId: true,
					inviterId: true,
					grants: { select: targetPath, orderBy: { createdAt: "asc" }, take: 1 },
				},
			});
			const first = i?.grants[0];
			return (
				i && {
					organizationId: i.organizationId,
					...(first
						? fromTargetColumns(first)
						: { projectId: null, timelineId: null, exportId: null }),
					ownerId: i.inviterId,
				}
			);
		}
		case "inviteLink": {
			const l = await prisma.inviteLink.findUnique({
				where: { id },
				select: {
					organizationId: true,
					createdById: true,
					projectId: true,
					timelineId: true,
					timeline: { select: { projectId: true } },
				},
			});
			return (
				l && {
					organizationId: l.organizationId,
					projectId: l.projectId ?? l.timeline?.projectId ?? null,
					timelineId: l.timelineId,
					exportId: null,
					ownerId: l.createdById,
				}
			);
		}
		case "grant": {
			const g = await prisma.memberGrant.findUnique({
				where: { id },
				select: { createdById: true, member: { select: { organizationId: true } }, ...targetPath },
			});
			return (
				g && {
					organizationId: g.member.organizationId,
					...fromTargetColumns(g),
					ownerId: g.createdById,
				}
			);
		}
		case "member": {
			// Org-level: only org-wide roles pass. Member/Reviewer see colleagues
			// via a filtered list query, not via authorize().
			const m = await prisma.member.findUnique({ where: { id }, select: { organizationId: true } });
			return (
				m && {
					organizationId: m.organizationId,
					projectId: null,
					timelineId: null,
					exportId: null,
					ownerId: null,
				}
			);
		}
	}
}

// ─── Grants ─────────────────────────────────────────────────────────────────

/**
 * The member's grant at or above the target, by its role; null without one.
 * A project grant covers everything in the project, also timelines created later; a timeline
 * grant its exports, also later ones. An export grant only that one export. Grants don't nest, so
 * at most one covers a target strictly.
 *
 * Loose: a grant anywhere below counts too. On a project: any timeline or export grant in it.
 * On a timeline (only with `throughExports`, see authorize()): any export grant in it. Of several,
 * the highest role counts.
 */
async function grantAt(
	memberId: string,
	target: ResolvedTarget,
	loose: boolean,
): Promise<GrantRole | null> {
	if (!target.projectId) return null; // org-level targets are never covered by a grant

	const or: Prisma.MemberGrantWhereInput[] = [{ projectId: target.projectId }];
	if (target.timelineId) or.push({ timelineId: target.timelineId });
	if (target.exportId) or.push({ exportId: target.exportId });
	if (loose && !target.timelineId) {
		or.push(
			{ timeline: { projectId: target.projectId } },
			{ export: { timeline: { projectId: target.projectId } } },
		);
	} else if (loose && !target.exportId) {
		or.push({ export: { timelineId: target.timelineId! } });
	}

	const grants = await prisma.memberGrant.findMany({
		where: { memberId, OR: or },
		select: { role: true },
	});
	return grants.reduce<GrantRole | null>((top, g) => higherGrantRole(top, g.role), null);
}

// ─── Accessible resources (list queries) ────────────────────────────────────
// Same grant rules as `grantAt`, as a Prisma `where` for list queries:
// org-wide roles see everything in the org; everyone else only what lies at or
// below one of their grants. A project also counts as accessible when only one
// of its timelines is granted (the `loose` case in `grantAt`). Every grant role may read.

type AccessMember = Pick<Member, "id" | "organizationId" | "role">;

/** Projects with a grant on them or on one of their timelines (the plugins: pluginProjects) */
export function accessibleProjects(member: AccessMember): Prisma.ProjectWhereInput {
	const inOrg = { organizationId: member.organizationId };
	if (isOrgWide(member.role)) return inOrg;
	const mine = { some: { memberId: member.id } };
	return {
		...inOrg,
		OR: [{ memberGrants: mine }, { timelines: { some: { memberGrants: mine } } }],
	};
}

/** Timelines with a grant on them or their project: all of their exports are open */
export function accessibleTimelines(member: AccessMember): Prisma.TimelineWhereInput {
	const inOrg = { project: { organizationId: member.organizationId } };
	if (isOrgWide(member.role)) return inOrg;
	const mine = { some: { memberId: member.id } };
	return {
		...inOrg,
		OR: [{ memberGrants: mine }, { project: { memberGrants: mine } }],
	};
}

/** Exports in an accessible timeline, or granted on their own */
export function accessibleExports(member: AccessMember): Prisma.ExportWhereInput {
	if (isOrgWide(member.role)) return { timeline: accessibleTimelines(member) };
	return {
		OR: [
			{ timeline: accessibleTimelines(member) },
			{ memberGrants: { some: { memberId: member.id } } },
		],
	};
}

/** Grant roles that carry the plugin right (Editor, Manager) */
const PLUGIN_GRANT_ROLES = GRANT_ROLES.filter((r) => grantRoleAllows(r, "plugin", "use"));

/**
 * What the plugins list: projects with a grant that allows the plugins, on them or on one of their
 * timelines. Not those someone only reviews or watches: every call there would be refused.
 */
export function pluginProjects(member: AccessMember): Prisma.ProjectWhereInput {
	const inOrg = { organizationId: member.organizationId };
	if (isOrgWide(member.role)) return inOrg;
	const mine = { some: { memberId: member.id, role: { in: PLUGIN_GRANT_ROLES } } };
	return {
		...inOrg,
		OR: [{ memberGrants: mine }, { timelines: { some: { memberGrants: mine } } }],
	};
}

/** pluginProjects for timelines: a grant that allows the plugins on them or their project */
export function pluginTimelines(member: AccessMember): Prisma.TimelineWhereInput {
	const inOrg = { project: { organizationId: member.organizationId } };
	if (isOrgWide(member.role)) return inOrg;
	const mine = { some: { memberId: member.id, role: { in: PLUGIN_GRANT_ROLES } } };
	return {
		...inOrg,
		OR: [{ memberGrants: mine }, { project: { memberGrants: mine } }],
	};
}

/**
 * For the app's navigation: accessible projects, plus those someone reaches only through an
 * export grant (they see the way to it, nothing else in there). Not for the plugins.
 */
export function visibleProjects(member: AccessMember): Prisma.ProjectWhereInput {
	if (isOrgWide(member.role)) return accessibleProjects(member);
	return {
		organizationId: member.organizationId,
		OR: [
			accessibleProjects(member),
			{
				timelines: {
					some: { exports: { some: { memberGrants: { some: { memberId: member.id } } } } },
				},
			},
		],
	};
}

/** visibleProjects for timelines: accessible ones, plus those with a granted export */
export function visibleTimelines(member: AccessMember): Prisma.TimelineWhereInput {
	if (isOrgWide(member.role)) return accessibleTimelines(member);
	return {
		project: { organizationId: member.organizationId },
		OR: [
			accessibleTimelines(member),
			{ exports: { some: { memberGrants: { some: { memberId: member.id } } } } },
		],
	};
}

/**
 * In-memory version of `grantAt` for checking many targets at once: the role of the grant that
 * covers a target, null without one. Org-wide roles cover everything (as managers; can() doesn't
 * ask them about grants anyway).
 */
export async function grantScope(member: AccessMember) {
	if (isOrgWide(member.role))
		return {
			// eslint-disable-next-line @typescript-eslint/no-unused-vars
			covers: (_projectId: string, _timelineId?: string | null, _exportId?: string | null) =>
				"MANAGER" as GrantRole | null,
			// eslint-disable-next-line @typescript-eslint/no-unused-vars
			coversAny: (_projectId: string) => "MANAGER" as GrantRole | null,
		};
	const mine = await prisma.memberGrant.findMany({
		where: { memberId: member.id },
		select: {
			role: true,
			projectId: true,
			timelineId: true,
			exportId: true,
			timeline: { select: { projectId: true } },
			export: { select: { timeline: { select: { projectId: true } } } },
		},
	});

	const byId = (key: "projectId" | "timelineId" | "exportId") =>
		new Map(mine.flatMap((g) => (g[key] ? [[g[key], g.role] as const] : [])));
	const projects = byId("projectId");
	const timelines = byId("timelineId");
	const exports = byId("exportId");
	const anyInProject = new Map<string, GrantRole>();
	for (const g of mine) {
		const projectId = g.projectId ?? g.timeline?.projectId ?? g.export!.timeline.projectId;
		anyInProject.set(projectId, higherGrantRole(anyInProject.get(projectId) ?? null, g.role)!);
	}

	return {
		covers: (projectId: string, timelineId?: string | null, exportId?: string | null) =>
			projects.get(projectId) ??
			(timelineId ? timelines.get(timelineId) : undefined) ??
			(exportId ? exports.get(exportId) : undefined) ??
			null,
		coversAny: (projectId: string) => anyInProject.get(projectId) ?? null,
	};
}

/** Same rules as authorize(), for many targets at once and without throwing. For UI flags. */
export async function accessChecker(
	member: AccessMember & { userId: string; canCreateProjects: boolean },
) {
	const scope = await grantScope(member);
	return <A extends Area>(
		area: A,
		action: Action<A>,
		t: {
			projectId: string | null;
			timelineId?: string | null;
			exportId?: string | null;
			ownerId?: string | null;
			loose?: boolean;
		},
	) =>
		can(member.role, area, action, {
			isOwn: t.ownerId != null && t.ownerId === member.userId,
			grant: !t.projectId
				? null
				: t.loose
					? scope.coversAny(t.projectId)
					: scope.covers(t.projectId, t.timelineId, t.exportId),
			canCreateProjects: member.canCreateProjects,
		});
}

// ─── Members ────────────────────────────────────────────────────────────────

/** Membership of the signed-in user in their active organization, null if there is none. */
export async function getActiveMember() {
	const { user, session } = getRequestEvent().locals;
	const organizationId = session?.activeOrganizationId;
	if (!user || !organizationId) return null;
	return await prisma.member.findFirst({ where: { organizationId, userId: user.id } });
}

function requireUser() {
	const { user } = getRequestEvent().locals;
	if (!user) error(401, "Not signed in");
	return user;
}

async function requireMember(organizationId: string, userId: string) {
	const member = await prisma.member.findFirst({ where: { organizationId, userId } });
	// 404, not 403: don't reveal that the org exists
	if (!member) error(404, "Not found");
	return member;
}

/**
 * Whether the signed-in user may use the plugins on the target: owners and admins, and members
 * whose grant there allows it (Editor, Manager). Where nothing is granted (the organization
 * itself, e.g. creating a project) who may start projects. null when the target doesn't exist or
 * the user isn't in its organization. For the plugin API's own error; prefer authorize().
 */
export async function pluginAllowedAt(target: Target) {
	const user = requireUser();
	const resolved = await resolveTarget(target);
	if (!resolved) return null;
	const member = await prisma.member.findFirst({
		where: { organizationId: resolved.organizationId, userId: user.id },
	});
	if (!member) return null;
	const grant = isOrgWide(member.role) ? null : await grantAt(member.id, resolved, true);
	return pluginAllowed(member, grant);
}

/**
 * The plugin right for a member acting with `grant` (null: none there): owners and admins always,
 * members as their grant allows, and without one only who may start projects.
 */
export const pluginAllowed = (
	member: { role: OrgRole; canCreateProjects: boolean },
	grant: GrantRole | null,
) =>
	isOrgWide(member.role) ||
	(grant ? can(member.role, "plugin", "use", { grant }) : member.canCreateProjects);

/** For checks about who someone is, e.g. "admins and above". Prefer authorize(). */
export async function requireOrgRole(organizationId: string, minRole: OrgRole) {
	const user = requireUser();
	const member = await requireMember(organizationId, user.id);
	if (!hasRoleOrHigher(member.role, minRole)) error(403, "Not allowed");
	return member;
}

/**
 * When does a grant on any timeline inside the project count?
 * - reading a project (navigating into it with a timeline grant)
 * - anything about categories (they live on the project)
 */
function isLoose(
	resolved: ResolvedTarget,
	target: Target,
	area: Area,
	action: string,
	throughExports = false,
) {
	return (
		resolved.anyGrantInProject === true ||
		(target.type === "project" && (action === "read" || area === "category")) ||
		(throughExports && target.type === "timeline" && action === "read")
	);
}

// ─── authorize ──────────────────────────────────────────────────────────────

type AuthorizeOptions = {
	/**
	 * Reading a timeline also passes with just one of its exports granted: the app's way to that
	 * export (breadcrumbs, the export list, which then lists only that export). Never for the
	 * plugins, they work on whole timelines.
	 */
	throughExports?: boolean;
};

/**
 * Loads the target and the current user's membership, then asks `can()`.
 * Throws 401 / 403 / 404, otherwise returns what the caller needs next.
 *
 * The org always comes from the target, never from the request:
 * otherwise an admin of org A could act on a target in org B.
 */
export async function authorize<A extends Area>(
	area: A,
	action: Action<A>,
	target: Target,
	options: AuthorizeOptions = {},
) {
	const user = requireUser();

	const resolved = await resolveTarget(target);
	if (!resolved) error(404, "Not found");

	const member = await requireMember(resolved.organizationId, user.id);

	const loose = isLoose(resolved, target, area, action, options.throughExports);

	const ctx = {
		isOwn: resolved.ownerId !== null && resolved.ownerId === user.id,
		grant: isOrgWide(member.role) ? null : await grantAt(member.id, resolved, loose),
		canCreateProjects: member.canCreateProjects,
	};

	if (!can(member.role, area, action, ctx)) {
		// 403 only if the user may see the target at all, otherwise pretend it doesn't exist
		const visible = await canSee(member, target, resolved, ctx, options.throughExports);
		error(visible ? 403 : 404, visible ? "Not allowed" : "Not found");
	}

	/** grant: the role of the user's grant there, for further checks on the same target */
	return { user, member, target: resolved, grant: ctx.grant };
}
const MAX_BULK_IDS = 500;

export async function authorizeMarkers(
	action: "update" | "delete" | "resolve" | "share",
	exportId: string,
	ids: string[],
) {
	const unique = [...new Set(ids)];
	if (unique.length === 0) error(400, "No markers given");
	if (unique.length > MAX_BULK_IDS) error(400, "Too many markers, 500 is the limit");

	const { user, member, target, grant } = await authorize("export", "read", {
		type: "export",
		id: exportId,
	});

	const markers = await prisma.marker.findMany({
		where: { id: { in: unique }, exportId },
		// guestId: live events reach the tabs of guests whose markers change
		select: { id: true, authorId: true, categoryId: true, guestId: true },
	});

	if (markers.length !== unique.length) error(404, "Not found");

	const allowedForAll = can(member.role, "marker", action, { grant, isOwn: false });
	if (!allowedForAll) {
		// Own markers only, where the role has the action at all (a reviewer can't share any)
		const allowedForOwn = can(member.role, "marker", action, { grant, isOwn: true });
		const allOwn = markers.every((m) => m.authorId !== null && m.authorId === user.id);
		if (!allowedForOwn || !allOwn) error(403, "Not allowed");
	}

	return { user, member, target, grant, markers };
}

async function canSee(
	member: { id: string; role: OrgRole },
	target: Target,
	resolved: ResolvedTarget,
	ctx: { isOwn: boolean; grant: GrantRole | null },
	throughExports = false,
) {
	const actions: readonly string[] = ACTIONS[target.type];
	// Areas without a read action (organization, grant): being a member is enough
	if (!actions.includes("read")) return true;

	// "Could they read it?" must use the grant rule of a real read,
	// which can be looser than the one of the denied action.
	let grantForRead = ctx.grant;
	if (!grantForRead && isLoose(resolved, target, target.type, "read", throughExports)) {
		grantForRead = await grantAt(member.id, resolved, true);
	}

	return can(member.role, target.type, "read" as Action<typeof target.type>, {
		...ctx,
		grant: grantForRead,
	});
}

/** Gate for anything addressed by `mediaId`: requires read access to the export the media belongs to. */
export async function requireMediaAccess(mediaId: string) {
	const exp = await prisma.export.findFirst({ where: { mediaId }, select: { id: true } });
	if (!exp) error(404, "Not found");
	return await authorize("export", "read", { type: "export", id: exp.id });
}
