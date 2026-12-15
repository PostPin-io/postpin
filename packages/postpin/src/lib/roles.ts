import { GrantRole, OrgRole } from "@postpin-io/shared/db/enums";

// ─── Actions ────────────────────────────────────────────────────────────────

/** Every action that exists, per area. Single source of truth for the types below. */
export const ACTIONS = {
	project: ["read", "create", "rename", "delete"],
	timeline: ["read", "create", "rename", "delete", "uploadMetadata"],
	export: ["read", "upload", "rename", "delete"],
	/**
	 * `resolve`: close a marker as done, or open it again. `share`: show it to the guests of the
	 * export's share links. `respondToGuests`: a response the guests who see the marker read too
	 * (`respond` alone writes internal notes). Both are about what leaves the team, like a share link.
	 */
	marker: ["read", "create", "update", "delete", "respond", "resolve", "share", "respondToGuests"],
	category: ["read", "create", "update", "delete"],
	/**
	 * The organization's own category presets; the built-in ones are code and can't be changed.
	 * `apply` adds a preset's categories to a project: setting up the project, not reviewing it.
	 */
	categoryPreset: ["read", "apply", "create", "delete"],
	/** E-mail invitation to the org, a project or a timeline */
	invitation: ["read", "create", "update", "delete"],
	/** Shareable invite link to the org, a project or a timeline */
	inviteLink: ["read", "create", "delete"],
	/** Visitor link, exports only. Visitor rights live on the link, not here. */
	shareLink: ["read", "create", "update", "delete"],
	/** Access to a project or timeline for an existing org member */
	grant: ["create", "delete"],
	member: ["read", "updateRole", "remove"],
	organization: ["rename", "delete", "updateSettings"],
	/**
	 * The PostPin plugins (Resolve, Premiere, PostPin Desktop) and the REST API they speak. Not for
	 * reviewers: they review in the browser, and the plugins are about rendering, uploading and
	 * syncing everyone's markers.
	 */
	plugin: ["use"],
} as const;

export type Area = keyof typeof ACTIONS;
export type Action<A extends Area> = (typeof ACTIONS)[A][number];

type Rule = {
	/** Only on resources the user created themselves */
	onlyOwn?: true;
	/**
	 * Allowed without a grant on the target: creating a new top-level project. For members only
	 * with `canCreateProjects` (owners and admins always)
	 */
	withoutGrant?: true;
};

type Permissions = { [A in Area]?: { [K in Action<A>]?: Rule } };

// ─── Matrix ─────────────────────────────────────────────────────────────────
// Each role inherits everything from the role below it. An action listed again
// replaces the inherited rule (e.g. Member drops `onlyOwn` on markers).
// `reviewer` is no organization role, only a grant role (below); the members build on it.

const all: Rule = {};
const own: Rule = { onlyOwn: true };

const reviewer = {
	project: { read: all },
	timeline: { read: all },
	export: { read: all },
	marker: { read: all, create: all, respond: all, update: own, delete: own, resolve: own },
	category: { read: all, create: all, update: own, delete: own },
	categoryPreset: { read: all },
	member: { read: all },
} satisfies Permissions;

const member = extend(reviewer, {
	project: { create: { withoutGrant: true }, rename: all, delete: all },
	timeline: { create: all, rename: all, delete: all, uploadMetadata: all },
	export: { upload: all, rename: all, delete: all },
	marker: { update: all, delete: all, resolve: all, share: all, respondToGuests: all },
	category: { update: all, delete: all },
	categoryPreset: { apply: all, create: all, delete: own },
	invitation: { read: all, create: all, delete: own, update: own },
	inviteLink: { read: all, create: all, delete: own },
	shareLink: { read: all, create: all, update: own, delete: own },
	grant: { create: all, delete: own },
	plugin: { use: all },
});

const admin = extend(member, {
	categoryPreset: { delete: all },
	invitation: { delete: all, update: all },
	inviteLink: { delete: all },
	shareLink: { update: all, delete: all },
	grant: { delete: all },
	member: { updateRole: all, remove: all },
	organization: { updateSettings: all },
});

const owner = extend(admin, {
	organization: { rename: all, delete: all },
});

/** What each organization role may do; for members only within their grants (can()) */
export const orgRoles: Record<OrgRole, Permissions> = {
	[OrgRole.OWNER]: owner,
	[OrgRole.ADMIN]: admin,
	[OrgRole.MEMBER]: member,
};

// ─── Roles per grant ────────────────────────────────────────────────────────
// What a member may do where a grant gives them access: in its project, timeline or export and
// everything inside (can()). Owners and admins need no grants.

const viewer = {
	project: { read: all },
	timeline: { read: all },
	export: { read: all },
	marker: { read: all },
	category: { read: all },
	categoryPreset: { read: all },
	/** Colleagues in what they see, on the members page; like every grant role */
	member: { read: all },
} satisfies Permissions;

/** A member's rights without handing out access: no people, invitations or invite links */
const editor: Permissions = { ...member, grant: {}, invitation: {}, inviteLink: {} };

export const grantRoles: Record<GrantRole, Permissions> = {
	[GrantRole.MANAGER]: member,
	[GrantRole.EDITOR]: editor,
	[GrantRole.REVIEWER]: reviewer,
	[GrantRole.VIEWER]: viewer,
};

function extend(base: Permissions, extra: Permissions): Permissions {
	const merged: Permissions = { ...base };
	for (const area of Object.keys(extra) as Area[]) {
		// new object per area, so `base` is never mutated
		merged[area] = { ...base[area], ...extra[area] } as never;
	}
	return merged;
}

// ─── Organization roles ─────────────────────────────────────────────────────

const RANK: Record<OrgRole, number> = {
	[OrgRole.MEMBER]: 0,
	[OrgRole.ADMIN]: 1,
	[OrgRole.OWNER]: 2,
};
/** Display names. Record<OrgRole, …> → a new role without a label is a type error. */
export const ORG_ROLE_LABELS: Record<OrgRole, string> = {
	[OrgRole.OWNER]: "Owner",
	[OrgRole.ADMIN]: "Admin",
	[OrgRole.MEMBER]: "Member",
};

export const ORG_ROLE_DESCRIPTIONS: Record<OrgRole, string> = {
	[OrgRole.OWNER]: "Everything, also renaming and deleting the organization",
	[OrgRole.ADMIN]: "Sees every project, manages members and settings",
	[OrgRole.MEMBER]: "Sees only what they are given access to",
};

/** Next to the switch on the members page and in the invite form */
export const CREATE_PROJECTS_LABEL = "Can create projects";
export const CREATE_PROJECTS_DESCRIPTION = "Starts new projects and manages them";

/**
 * Label for any role value, also the plain strings better-auth hands out
 * (`$activeMember.data.role`, `invite.role`). Unknown values are shown as they are.
 */
export const orgRoleLabel = (role: string | null | undefined) =>
	role
		? Object.hasOwn(ORG_ROLE_LABELS, role)
			? ORG_ROLE_LABELS[role as OrgRole]
			: role
		: "Unknown";

/** Highest first */
export const ORG_ROLES = (Object.keys(RANK) as OrgRole[]).sort((a, b) => RANK[b] - RANK[a]);

/**
 * better-auth types roles as plain strings. Turns such a value into an `OrgRole`,
 * or null if it isn't one (e.g. an old lowercase "member").
 */
export const toOrgRole = (value: string | null | undefined): OrgRole | null =>
	ORG_ROLES.includes(value as OrgRole) ? (value as OrgRole) : null;

/** These roles act org-wide; members only below their grants */
export const ORG_WIDE_ROLES: OrgRole[] = [OrgRole.OWNER, OrgRole.ADMIN];

/** Roles that can be handed out via invitation or invite link */
export type InviteRole = Exclude<OrgRole, typeof OrgRole.OWNER>;
export const INVITE_ROLES = ORG_ROLES.filter((r): r is InviteRole => r !== OrgRole.OWNER);

/** Unknown roles never pass */
export const hasRoleOrHigher = (test: OrgRole, against: OrgRole) =>
	(RANK[test] ?? -1) >= (RANK[against] ?? Number.POSITIVE_INFINITY);

export const isOrgWide = (role: OrgRole) => ORG_WIDE_ROLES.includes(role);

// ─── Grant roles ────────────────────────────────────────────────────────────

const GRANT_RANK: Record<GrantRole, number> = {
	[GrantRole.VIEWER]: 0,
	[GrantRole.REVIEWER]: 1,
	[GrantRole.EDITOR]: 2,
	[GrantRole.MANAGER]: 3,
};
/** Highest first */
export const GRANT_ROLES = (Object.keys(GRANT_RANK) as GrantRole[]).sort(
	(a, b) => GRANT_RANK[b] - GRANT_RANK[a],
);

export const GRANT_ROLE_LABELS: Record<GrantRole, string> = {
	[GrantRole.MANAGER]: "Manager",
	[GrantRole.EDITOR]: "Editor",
	[GrantRole.REVIEWER]: "Reviewer",
	[GrantRole.VIEWER]: "Viewer",
};

export const GRANT_ROLE_DESCRIPTIONS: Record<GrantRole, string> = {
	[GrantRole.MANAGER]: "Edits, and adds or removes people",
	[GrantRole.EDITOR]: "Uploads, renames and resolves markers",
	[GrantRole.REVIEWER]: "Watches and adds markers",
	[GrantRole.VIEWER]: "Only watches",
};

/** The higher of two grant roles; null counts as none */
export const higherGrantRole = (a: GrantRole | null, b: GrantRole | null) =>
	!a ? b : !b ? a : GRANT_RANK[a] >= GRANT_RANK[b] ? a : b;

/** `next` allows less than `current`: lowering a grant to it takes rights away */
export const isLowerGrantRole = (next: GrantRole, current: GrantRole) =>
	GRANT_RANK[next] < GRANT_RANK[current];

/**
 * Preselected where someone is given access in the dialog: who may start projects is on the
 * team and edits; everyone else reviews
 */
export const suggestedGrantRole = (p: { canCreateProjects: boolean }): GrantRole =>
	p.canCreateProjects ? GrantRole.EDITOR : GrantRole.REVIEWER;

// ─── Checks ─────────────────────────────────────────────────────────────────

export type AccessContext = {
	/** The user created the target resource */
	isOwn?: boolean;
	/**
	 * Role of the user's grant at or above the target, null without one (ignored for org-wide
	 * roles). Within the grant a member may do what this role allows.
	 */
	grant?: GrantRole | null;
	/** Member.canCreateProjects: needed for what a member may do without a grant (`withoutGrant`) */
	canCreateProjects?: boolean;
};

/** Matrix only: does the role have this action at all? For UI gating, not for authorization. */
export function orgRoleAllows<A extends Area>(role: OrgRole, area: A, action: Action<A>): boolean {
	return getRule(orgRoles[role], area, action) !== undefined;
}

/** Matrix only, for a grant role: does it have this action at all? For UI gating. */
export function grantRoleAllows<A extends Area>(role: GrantRole, area: A, action: Action<A>) {
	return getRule(grantRoles[role], area, action) !== undefined;
}

/**
 * Whether a member may use the plugins in their organization: owners and admins, who may start
 * projects (they manage those), and who edits or manages a project or timeline there.
 * Reviewers and viewers review in the browser. Each API call still checks the grant it acts in.
 * `grantRoles`: of the grants on projects and timelines only. A grant on a single export gives no
 * plugin right: the plugins work on whole timelines and never list it (pluginTimelines).
 */
export const mayUsePluginsIn = (
	member: { role: OrgRole; canCreateProjects: boolean },
	grantRoles: readonly GrantRole[],
) =>
	isOrgWide(member.role) ||
	member.canCreateProjects ||
	grantRoles.some((r) => grantRoleAllows(r, "plugin", "use"));

/**
 * Whether a member may leave markers anywhere in their organization: owners and admins, who may
 * start projects (they manage those), and who reviews, edits or manages something there. Not who
 * only watches (Viewer everywhere). Each marker still checks the grant it is left in.
 */
export const mayLeaveMarkersIn = (
	member: { role: OrgRole; canCreateProjects: boolean },
	grantRoles: readonly GrantRole[],
) =>
	isOrgWide(member.role) ||
	member.canCreateProjects ||
	grantRoles.some((r) => grantRoleAllows(r, "marker", "create"));

/** Shown where an account without the plugin right anywhere tries to sign in a plugin */
export const PLUGIN_SIGN_IN_DENIED =
	"PostPin plugins need Editor or Manager access to a project or timeline, or the right to create projects. The plugins upload exports and sync everyone's markers, which reviewing doesn't include. Ask whoever manages your project, or review right here in the browser.";

/**
 * Full check. Fails closed: if a rule needs `isOwn` or a `grant` and the
 * context does not say `true`, the answer is `false`.
 */
export function can<A extends Area>(
	role: OrgRole,
	area: A,
	action: Action<A>,
	ctx: AccessContext = {},
): boolean {
	const rule = getRule(orgRoles[role], area, action);
	if (!rule) return false;
	if (rule.onlyOwn && ctx.isOwn !== true) return false;
	if (isOrgWide(role)) return true;
	if (rule.withoutGrant) return ctx.canCreateProjects === true;
	// Within a grant: its role must allow it too
	if (!ctx.grant) return false;
	const grantRule = getRule(grantRoles[ctx.grant], area, action);
	if (!grantRule) return false;
	return !grantRule.onlyOwn || ctx.isOwn === true;
}

function getRule<A extends Area>(
	permissions: Permissions | undefined,
	area: A,
	action: Action<A>,
): Rule | undefined {
	const rules = permissions?.[area] as Partial<Record<Action<A>, Rule>> | undefined;
	return rules?.[action];
}

/** May `actor` hand out `role` via invitation / invite link? Never owner, never above own role. */
export const canInviteAs = (actor: OrgRole, role: OrgRole) =>
	role !== OrgRole.OWNER && hasRoleOrHigher(actor, role);

/**
 * May `actor` change the role of a member who currently has `target` to `next`?
 * `ownerCount` = owners in the org right now (protects the last owner).
 */
export function canChangeRole(
	actor: OrgRole,
	target: OrgRole,
	next: OrgRole,
	ownerCount: number,
): boolean {
	if (!orgRoleAllows(actor, "member", "updateRole")) return false;
	if (!hasRoleOrHigher(actor, target) || !hasRoleOrHigher(actor, next)) return false;
	if (target === OrgRole.OWNER && next !== OrgRole.OWNER && ownerCount <= 1) return false;
	return true;
}

/** May `actor` remove a member who has `target` from the org? */
export function canRemoveMember(actor: OrgRole, target: OrgRole, ownerCount: number): boolean {
	if (!orgRoleAllows(actor, "member", "remove")) return false;
	if (!hasRoleOrHigher(actor, target)) return false;
	if (target === OrgRole.OWNER && ownerCount <= 1) return false;
	return true;
}

/** Anyone may leave, except the last owner. */
export const canLeave = (role: OrgRole, ownerCount: number) =>
	role !== OrgRole.OWNER || ownerCount > 1;

/**
 * May `actor` switch "Can create projects" for a member who has `target`? Only members have the
 * switch (owners and admins always may), and only who may change their role.
 */
export const canChangeCreateProjects = (actor: OrgRole, target: OrgRole) =>
	target === OrgRole.MEMBER &&
	orgRoleAllows(actor, "member", "updateRole") &&
	hasRoleOrHigher(actor, target);
