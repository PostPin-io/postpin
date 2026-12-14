import { GrantRole, Role } from "@postpin-io/shared/db/enums";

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
	/** Allowed without a grant on the target (e.g. creating a new top-level project) */
	withoutGrant?: true;
};

type Permissions = { [A in Area]?: { [K in Action<A>]?: Rule } };

// ─── Matrix ─────────────────────────────────────────────────────────────────
// Each role inherits everything from the role below it. An action listed again
// replaces the inherited rule (e.g. Member drops `onlyOwn` on markers).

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

export const roles: Record<Role, Permissions> = {
	[Role.OWNER]: owner,
	[Role.ADMIN]: admin,
	[Role.MEMBER]: member,
	[Role.REVIEWER]: reviewer,
};

// ─── Roles per grant ────────────────────────────────────────────────────────
// What someone may do where a grant gives them access: in its project, timeline or export and
// everything inside. Checked on top of the organization role, which stays the ceiling (can()):
// a manager who is a reviewer of the organization still only reviews.

const viewer = {
	project: { read: all },
	timeline: { read: all },
	export: { read: all },
	marker: { read: all },
	category: { read: all },
	categoryPreset: { read: all },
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

// ─── Roles ──────────────────────────────────────────────────────────────────

const RANK: Record<Role, number> = {
	[Role.REVIEWER]: 0,
	[Role.MEMBER]: 1,
	[Role.ADMIN]: 2,
	[Role.OWNER]: 3,
};
/** Display names for roles. Record<Role, …> → a new role without a label is a type error. */
export const ROLE_LABELS: Record<Role, string> = {
	[Role.OWNER]: "Owner",
	[Role.ADMIN]: "Admin",
	[Role.MEMBER]: "Member",
	[Role.REVIEWER]: "Reviewer",
};

/**
 * Label for any role value, also the plain strings better-auth hands out
 * (`$activeMember.data.role`, `invite.role`). Unknown values are shown as they are.
 */
export const roleLabel = (role: string | null | undefined) =>
	role ? (Object.hasOwn(ROLE_LABELS, role) ? ROLE_LABELS[role as Role] : role) : "Unknown";

/** Highest first */
export const ORG_ROLES = (Object.keys(RANK) as Role[]).sort((a, b) => RANK[b] - RANK[a]);

/**
 * better-auth types roles as plain strings. Turns such a value into a `Role`,
 * or null if it isn't one (e.g. an old lowercase "member").
 */
export const toRole = (value: string | null | undefined): Role | null =>
	ORG_ROLES.includes(value as Role) ? (value as Role) : null;

export const MANAGER_ROLES: Role[] = [Role.OWNER, Role.ADMIN];
/** These roles act org-wide; all others only below their grants */
const ORG_WIDE_ROLES: Role[] = MANAGER_ROLES;

/** Roles that can be handed out via invitation or invite link */
export type InviteRole = Exclude<Role, typeof Role.OWNER>;
export const INVITE_ROLES = ORG_ROLES.filter((r): r is InviteRole => r !== Role.OWNER);
/**
 * Roles offered when inviting to a project or timeline, default first. No Admin: admins see the
 * whole organization, so tying them to one project would mislead.
 */
export const TARGET_INVITE_ROLES: InviteRole[] = [Role.REVIEWER, Role.MEMBER];

/** Unknown roles never pass */
export const hasRoleOrHigher = (test: Role, against: Role) =>
	(RANK[test] ?? -1) >= (RANK[against] ?? Number.POSITIVE_INFINITY);

export const isOrgWide = (role: Role) => ORG_WIDE_ROLES.includes(role);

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

/**
 * The highest grant role an organization role can make use of: a reviewer of the organization
 * reviews at most. Owners and admins need no grants.
 */
export const maxGrantRole = (role: Role): GrantRole =>
	role === Role.REVIEWER ? GrantRole.REVIEWER : GrantRole.MANAGER;

/** The grant roles someone with this organization role can be given, highest first */
export const grantRolesFor = (role: Role) =>
	GRANT_ROLES.filter((r) => GRANT_RANK[r] <= GRANT_RANK[maxGrantRole(role)]);

/** What a grant lets them do: its role, capped by their organization role */
export const effectiveGrantRole = (grant: GrantRole, role: Role): GrantRole =>
	GRANT_RANK[grant] <= GRANT_RANK[maxGrantRole(role)] ? grant : maxGrantRole(role);

/**
 * The role of a grant nobody picked one for (invite links, the creator of a project, older
 * callers): what the organization role allowed before there were roles per grant.
 */
export const defaultGrantRole = (role: Role): GrantRole => maxGrantRole(role);

/** Preselected where someone is given access in the dialog: editing, not handing out access */
export const suggestedGrantRole = (role: Role): GrantRole =>
	role === Role.REVIEWER ? GrantRole.REVIEWER : GrantRole.EDITOR;

/**
 * The organization role an e-mail invitation for a grant role carries: who may edit joins as a
 * member, who only reviews or watches as a reviewer.
 */
export const inviteRoleFor = (grant: GrantRole): InviteRole =>
	grant === GrantRole.MANAGER || grant === GrantRole.EDITOR ? Role.MEMBER : Role.REVIEWER;

// ─── Checks ─────────────────────────────────────────────────────────────────

export type AccessContext = {
	/** The user created the target resource */
	isOwn?: boolean;
	/**
	 * Role of the user's grant at or above the target, null without one (ignored for org-wide
	 * roles). Within the grant the user may do what both their organization role and this role
	 * allow.
	 */
	grant?: GrantRole | null;
};

/** Matrix only: does the role have this action at all? For UI gating, not for authorization. */
export function roleAllows<A extends Area>(role: Role, area: A, action: Action<A>): boolean {
	return getRule(roles[role], area, action) !== undefined;
}

/** Matrix only, for a grant role: does it have this action at all? For UI gating. */
export function grantRoleAllows<A extends Area>(role: GrantRole, area: A, action: Action<A>) {
	return getRule(grantRoles[role], area, action) !== undefined;
}

/**
 * Whether someone with these organization roles may sign in a plugin: in at least one organization
 * they may use it. Without any organization yet they may too: the first one they create makes them
 * its owner.
 */
export const mayUsePlugins = (roles: Role[]) =>
	roles.length === 0 || roles.some((role) => roleAllows(role, "plugin", "use"));

/** Shown where a reviewer-only account tries to sign in a plugin */
export const PLUGIN_SIGN_IN_DENIED =
	"PostPin plugins need the Member role, and you're a Reviewer in all your organizations. The plugins upload exports and sync everyone's markers, and a reviewer can do neither. Ask an admin to change your role, or review right here in the browser.";

/**
 * Full check. Fails closed: if a rule needs `isOwn` or a `grant` and the
 * context does not say `true`, the answer is `false`.
 */
export function can<A extends Area>(
	role: Role,
	area: A,
	action: Action<A>,
	ctx: AccessContext = {},
): boolean {
	const rule = getRule(roles[role], area, action);
	if (!rule) return false;
	if (rule.onlyOwn && ctx.isOwn !== true) return false;
	if (isOrgWide(role) || rule.withoutGrant) return true;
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
export const canInviteAs = (actor: Role, role: Role) =>
	role !== Role.OWNER && hasRoleOrHigher(actor, role);

/**
 * May `actor` change the role of a member who currently has `target` to `next`?
 * `ownerCount` = owners in the org right now (protects the last owner).
 */
export function canChangeRole(actor: Role, target: Role, next: Role, ownerCount: number): boolean {
	if (!roleAllows(actor, "member", "updateRole")) return false;
	if (!hasRoleOrHigher(actor, target) || !hasRoleOrHigher(actor, next)) return false;
	if (target === Role.OWNER && next !== Role.OWNER && ownerCount <= 1) return false;
	return true;
}

/** May `actor` remove a member who has `target` from the org? */
export function canRemoveMember(actor: Role, target: Role, ownerCount: number): boolean {
	if (!roleAllows(actor, "member", "remove")) return false;
	if (!hasRoleOrHigher(actor, target)) return false;
	if (target === Role.OWNER && ownerCount <= 1) return false;
	return true;
}

/** Anyone may leave, except the last owner. */
export const canLeave = (role: Role, ownerCount: number) => role !== Role.OWNER || ownerCount > 1;
