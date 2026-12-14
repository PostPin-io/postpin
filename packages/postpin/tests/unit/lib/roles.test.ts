import { describe, expect, it } from "vitest";
import { GrantRole, Role } from "@postpin-io/shared/db/enums";
import {
	ACTIONS,
	INVITE_ROLES,
	MANAGER_ROLES,
	ORG_ROLES,
	ROLE_LABELS,
	can,
	canChangeRole,
	canInviteAs,
	canLeave,
	canRemoveMember,
	defaultGrantRole,
	effectiveGrantRole,
	GRANT_ROLES,
	grantRolesFor,
	hasRoleOrHigher,
	inviteRoleFor,
	isOrgWide,
	mayUsePlugins,
	roleAllows,
	roleLabel,
	roles,
	toRole,
	type Action,
	type Area,
} from "#lib/roles.ts";

const { OWNER, ADMIN, MEMBER, REVIEWER } = Role;

// ─── Expected matrix ────────────────────────────────────────────────────────
// Written out by hand per role, deliberately without inheritance, so that every
// change to the matrix in roles.ts shows up as a diff here.
//
//   all  = allowed (non-org-wide roles still need a grant on the target)
//   own  = only on resources the user created
//   free = allowed without a grant on the target
//   -    = not allowed

type Rule = "all" | "own" | "free" | "-";
type Matrix = { [A in Area]: { [K in Action<A>]: Rule } };

const EXPECTED: Record<Role, Matrix> = {
	[REVIEWER]: {
		project: { read: "all", create: "-", rename: "-", delete: "-" },
		timeline: { read: "all", create: "-", rename: "-", delete: "-", uploadMetadata: "-" },
		export: { read: "all", upload: "-", rename: "-", delete: "-" },
		marker: {
			read: "all",
			create: "all",
			update: "own",
			delete: "own",
			respond: "all",
			resolve: "own",
			share: "-",
			respondToGuests: "-",
		},
		category: { read: "all", create: "all", update: "own", delete: "own" },
		categoryPreset: { read: "all", apply: "-", create: "-", delete: "-" },
		invitation: { read: "-", create: "-", update: "-", delete: "-" },
		inviteLink: { read: "-", create: "-", delete: "-" },
		shareLink: { read: "-", create: "-", update: "-", delete: "-" },
		grant: { create: "-", delete: "-" },
		member: { read: "all", updateRole: "-", remove: "-" },
		organization: { rename: "-", delete: "-", updateSettings: "-" },
		plugin: { use: "-" },
	},
	[MEMBER]: {
		project: { read: "all", create: "free", rename: "all", delete: "all" },
		timeline: { read: "all", create: "all", rename: "all", delete: "all", uploadMetadata: "all" },
		export: { read: "all", upload: "all", rename: "all", delete: "all" },
		marker: {
			read: "all",
			create: "all",
			update: "all",
			delete: "all",
			respond: "all",
			resolve: "all",
			share: "all",
			respondToGuests: "all",
		},
		category: { read: "all", create: "all", update: "all", delete: "all" },
		categoryPreset: { read: "all", apply: "all", create: "all", delete: "own" },
		invitation: { read: "all", create: "all", update: "own", delete: "own" },
		inviteLink: { read: "all", create: "all", delete: "own" },
		shareLink: { read: "all", create: "all", update: "own", delete: "own" },
		grant: { create: "all", delete: "own" },
		member: { read: "all", updateRole: "-", remove: "-" },
		organization: { rename: "-", delete: "-", updateSettings: "-" },
		plugin: { use: "all" },
	},
	[ADMIN]: {
		project: { read: "all", create: "free", rename: "all", delete: "all" },
		timeline: { read: "all", create: "all", rename: "all", delete: "all", uploadMetadata: "all" },
		export: { read: "all", upload: "all", rename: "all", delete: "all" },
		marker: {
			read: "all",
			create: "all",
			update: "all",
			delete: "all",
			respond: "all",
			resolve: "all",
			share: "all",
			respondToGuests: "all",
		},
		category: { read: "all", create: "all", update: "all", delete: "all" },
		categoryPreset: { read: "all", apply: "all", create: "all", delete: "all" },
		invitation: { read: "all", create: "all", update: "all", delete: "all" },
		inviteLink: { read: "all", create: "all", delete: "all" },
		shareLink: { read: "all", create: "all", update: "all", delete: "all" },
		grant: { create: "all", delete: "all" },
		member: { read: "all", updateRole: "all", remove: "all" },
		organization: { rename: "-", delete: "-", updateSettings: "all" },
		plugin: { use: "all" },
	},
	[OWNER]: {
		project: { read: "all", create: "free", rename: "all", delete: "all" },
		timeline: { read: "all", create: "all", rename: "all", delete: "all", uploadMetadata: "all" },
		export: { read: "all", upload: "all", rename: "all", delete: "all" },
		marker: {
			read: "all",
			create: "all",
			update: "all",
			delete: "all",
			respond: "all",
			resolve: "all",
			share: "all",
			respondToGuests: "all",
		},
		category: { read: "all", create: "all", update: "all", delete: "all" },
		categoryPreset: { read: "all", apply: "all", create: "all", delete: "all" },
		invitation: { read: "all", create: "all", update: "all", delete: "all" },
		inviteLink: { read: "all", create: "all", delete: "all" },
		shareLink: { read: "all", create: "all", update: "all", delete: "all" },
		grant: { create: "all", delete: "all" },
		member: { read: "all", updateRole: "all", remove: "all" },
		organization: { rename: "all", delete: "all", updateSettings: "all" },
		plugin: { use: "all" },
	},
};

/** Every (area, action) pair from ACTIONS */
const ALL_ACTIONS = (Object.keys(ACTIONS) as Area[]).flatMap((area) =>
	(ACTIONS[area] as readonly string[]).map((action) => ({ area, action })),
) as { area: Area; action: Action<Area> }[];

const expected = (role: Role, area: Area, action: string): Rule =>
	(EXPECTED[role][area] as Record<string, Rule>)[action];

/**
 * All four combinations of the context flags, plus "no context at all". A grant as manager allows
 * what the organization role does (roles per grant are tested below)
 */
const CONTEXTS = [
	undefined,
	{ isOwn: false, grant: null },
	{ isOwn: true, grant: null },
	{ isOwn: false, grant: GrantRole.MANAGER },
	{ isOwn: true, grant: GrantRole.MANAGER },
];

/** What `can()` must answer for a rule, derived from the legend above */
function expectedCan(role: Role, rule: Rule, ctx: (typeof CONTEXTS)[number]) {
	if (rule === "-") return false;
	const isOwn = ctx?.isOwn === true;
	const hasGrant = !!ctx?.grant;
	const grantOk = isOrgWide(role) || rule === "free" || hasGrant;
	const ownOk = rule !== "own" || isOwn;
	return grantOk && ownOk;
}

describe("expected matrix", () => {
	it("covers exactly the actions in ACTIONS, for every role", () => {
		for (const role of ORG_ROLES) {
			for (const area of Object.keys(ACTIONS) as Area[]) {
				expect(Object.keys(EXPECTED[role][area]).sort(), `${role}.${area}`).toEqual(
					[...ACTIONS[area]].sort(),
				);
			}
		}
	});
});

describe("roles matrix", () => {
	it("has an entry for every role", () => {
		expect(Object.keys(roles).sort()).toEqual(Object.values(Role).sort());
	});

	it("only contains areas and actions that exist in ACTIONS", () => {
		for (const role of ORG_ROLES) {
			for (const [area, rules] of Object.entries(roles[role])) {
				expect(ACTIONS, `${role}: unknown area ${area}`).toHaveProperty(area);
				for (const action of Object.keys(rules ?? {})) {
					expect(ACTIONS[area as Area], `${role}.${area}: unknown action`).toContain(action);
				}
			}
		}
	});
});

describe.each(ORG_ROLES)("%s", (role) => {
	it.each(ALL_ACTIONS)("roleAllows $area.$action", ({ area, action }) => {
		expect(roleAllows(role, area, action)).toBe(expected(role, area, action) !== "-");
	});

	it.each(ALL_ACTIONS)("can $area.$action in every context", ({ area, action }) => {
		const rule = expected(role, area, action);
		for (const ctx of CONTEXTS) {
			expect(can(role, area, action, ctx), JSON.stringify(ctx)).toBe(expectedCan(role, rule, ctx));
		}
	});
});

// ─── Invariants ─────────────────────────────────────────────────────────────

describe("invariants", () => {
	const pairs = ORG_ROLES.flatMap((higher) =>
		ORG_ROLES.filter((lower) => hasRoleOrHigher(higher, lower) && higher !== lower).map(
			(lower) => [higher, lower] as const,
		),
	);

	it.each(pairs)("%s can do everything %s can, in every context", (higher, lower) => {
		for (const { area, action } of ALL_ACTIONS) {
			for (const ctx of CONTEXTS) {
				if (can(lower, area, action, ctx)) {
					expect(can(higher, area, action, ctx), `${area}.${action} ${JSON.stringify(ctx)}`).toBe(
						true,
					);
				}
			}
		}
	});

	it("fails closed: unknown roles can do nothing", () => {
		for (const { area, action } of ALL_ACTIONS) {
			expect(can("GUEST" as Role, area, action, { isOwn: true, grant: GrantRole.MANAGER })).toBe(
				false,
			);
			expect(roleAllows("member" as Role, area, action)).toBe(false);
		}
	});

	it("fails closed: truthy non-true context values do not count", () => {
		const ctx = { isOwn: 1, grant: "yes" } as never;
		expect(can(MEMBER, "marker", "read", ctx)).toBe(false);
		expect(can(REVIEWER, "marker", "update", { grant: GrantRole.MANAGER, isOwn: 1 } as never)).toBe(
			false,
		);
	});

	it("non-org-wide roles never act on a target without a grant, except `free` rules", () => {
		for (const role of ORG_ROLES.filter((r) => !isOrgWide(r))) {
			for (const { area, action } of ALL_ACTIONS) {
				if (expected(role, area, action) === "free") continue;
				expect(can(role, area, action, { isOwn: true }), `${role} ${area}.${action}`).toBe(false);
			}
		}
	});

	it("only the owner can rename or delete the organization", () => {
		for (const role of ORG_ROLES) {
			expect(can(role, "organization", "rename")).toBe(role === OWNER);
			expect(can(role, "organization", "delete")).toBe(role === OWNER);
		}
	});
});

// ─── Role helpers ───────────────────────────────────────────────────────────

describe("ORG_ROLES / INVITE_ROLES / MANAGER_ROLES", () => {
	it("lists roles highest first", () => {
		expect(ORG_ROLES).toEqual([OWNER, ADMIN, MEMBER, REVIEWER]);
	});

	it("never offers OWNER for invitations", () => {
		expect(INVITE_ROLES).toEqual([ADMIN, MEMBER, REVIEWER]);
	});

	it("managers are owner and admin, and they are the org-wide roles", () => {
		expect(MANAGER_ROLES).toEqual([OWNER, ADMIN]);
		expect(ORG_ROLES.filter(isOrgWide)).toEqual([OWNER, ADMIN]);
	});
});

describe("hasRoleOrHigher", () => {
	it.each([
		[OWNER, OWNER, true],
		[OWNER, REVIEWER, true],
		[ADMIN, OWNER, false],
		[ADMIN, ADMIN, true],
		[MEMBER, ADMIN, false],
		[MEMBER, REVIEWER, true],
		[REVIEWER, MEMBER, false],
		[REVIEWER, REVIEWER, true],
	])("%s >= %s → %s", (test, against, result) => {
		expect(hasRoleOrHigher(test, against)).toBe(result);
	});

	it("unknown roles never pass, on either side", () => {
		expect(hasRoleOrHigher("x" as Role, REVIEWER)).toBe(false);
		expect(hasRoleOrHigher(OWNER, "x" as Role)).toBe(false);
		expect(hasRoleOrHigher("x" as Role, "x" as Role)).toBe(false);
	});
});

describe("ROLE_LABELS / roleLabel", () => {
	it("has a label for every role", () => {
		for (const role of Object.values(Role)) expect(ROLE_LABELS[role]).toBeTruthy();
	});

	it.each([
		[OWNER, "Owner"],
		[REVIEWER, "Reviewer"],
		["member", "member"],
		["something", "something"],
		["", "Unknown"],
		[null, "Unknown"],
		[undefined, "Unknown"],
	])("roleLabel(%j) → %j", (input, label) => {
		expect(roleLabel(input)).toBe(label);
	});

	it("does not resolve Object.prototype keys as labels", () => {
		expect(roleLabel("toString")).toBe("toString");
	});
});

describe("toRole", () => {
	it.each(Object.values(Role))("accepts %s", (role) => {
		expect(toRole(role)).toBe(role);
	});

	it.each(["member", "owner", "Admin", "", "GUEST", null, undefined])("rejects %j", (value) => {
		expect(toRole(value)).toBeNull();
	});
});

// ─── Member management ──────────────────────────────────────────────────────

describe("canInviteAs", () => {
	it.each([
		[OWNER, ADMIN, true],
		[OWNER, REVIEWER, true],
		[ADMIN, ADMIN, true],
		[ADMIN, MEMBER, true],
		[MEMBER, MEMBER, true],
		[MEMBER, REVIEWER, true],
		[MEMBER, ADMIN, false],
		[REVIEWER, REVIEWER, true],
		[REVIEWER, MEMBER, false],
	])("%s may invite as %s → %s", (actor, role, result) => {
		expect(canInviteAs(actor, role)).toBe(result);
	});

	it.each(ORG_ROLES)("%s may never invite as OWNER", (actor) => {
		expect(canInviteAs(actor, OWNER)).toBe(false);
	});
});

describe("canChangeRole", () => {
	it.each([MEMBER, REVIEWER])("%s may change nobody's role", (actor) => {
		for (const target of ORG_ROLES) {
			for (const next of ORG_ROLES) {
				expect(canChangeRole(actor, target, next, 2)).toBe(false);
			}
		}
	});

	it("admin may change roles up to admin, but never touch or create owners", () => {
		expect(canChangeRole(ADMIN, REVIEWER, MEMBER, 1)).toBe(true);
		expect(canChangeRole(ADMIN, MEMBER, ADMIN, 1)).toBe(true);
		expect(canChangeRole(ADMIN, ADMIN, REVIEWER, 1)).toBe(true);
		expect(canChangeRole(ADMIN, MEMBER, OWNER, 1)).toBe(false);
		expect(canChangeRole(ADMIN, OWNER, ADMIN, 2)).toBe(false);
	});

	it("owner may promote to owner and demote other owners", () => {
		expect(canChangeRole(OWNER, ADMIN, OWNER, 1)).toBe(true);
		expect(canChangeRole(OWNER, OWNER, ADMIN, 2)).toBe(true);
	});

	it("the last owner cannot be demoted", () => {
		for (const next of [ADMIN, MEMBER, REVIEWER]) {
			expect(canChangeRole(OWNER, OWNER, next, 1)).toBe(false);
			expect(canChangeRole(OWNER, OWNER, next, 0)).toBe(false);
		}
	});

	it("setting an owner to owner again is not a demotion", () => {
		expect(canChangeRole(OWNER, OWNER, OWNER, 1)).toBe(true);
	});
});

describe("canRemoveMember", () => {
	it.each([MEMBER, REVIEWER])("%s may remove nobody", (actor) => {
		for (const target of ORG_ROLES) expect(canRemoveMember(actor, target, 2)).toBe(false);
	});

	it("admin may remove up to admin, never an owner", () => {
		expect(canRemoveMember(ADMIN, REVIEWER, 1)).toBe(true);
		expect(canRemoveMember(ADMIN, MEMBER, 1)).toBe(true);
		expect(canRemoveMember(ADMIN, ADMIN, 1)).toBe(true);
		expect(canRemoveMember(ADMIN, OWNER, 3)).toBe(false);
	});

	it("owner may remove an owner unless it is the last one", () => {
		expect(canRemoveMember(OWNER, OWNER, 2)).toBe(true);
		expect(canRemoveMember(OWNER, OWNER, 1)).toBe(false);
		expect(canRemoveMember(OWNER, REVIEWER, 1)).toBe(true);
	});
});

describe("canLeave", () => {
	it.each([ADMIN, MEMBER, REVIEWER])("%s may always leave", (role) => {
		expect(canLeave(role, 0)).toBe(true);
		expect(canLeave(role, 1)).toBe(true);
	});

	it("an owner may leave only if another owner remains", () => {
		expect(canLeave(OWNER, 1)).toBe(false);
		expect(canLeave(OWNER, 2)).toBe(true);
	});
});

describe("mayUsePlugins", () => {
	it("needs the Member role in at least one organization", () => {
		expect(mayUsePlugins([REVIEWER])).toBe(false);
		expect(mayUsePlugins([REVIEWER, REVIEWER])).toBe(false);
		expect(mayUsePlugins([REVIEWER, MEMBER])).toBe(true);
		expect(mayUsePlugins([OWNER])).toBe(true);
	});

	it("lets someone without an organization in: the first one they create makes them its owner", () => {
		expect(mayUsePlugins([])).toBe(true);
	});
});

// ─── Roles per grant ────────────────────────────────────────────────────────

describe("roles per grant", () => {
	const contexts = (grant: GrantRole) => [
		{ isOwn: false, grant },
		{ isOwn: true, grant },
	];
	const lowerPairs = GRANT_ROLES.flatMap((higher, i) =>
		GRANT_ROLES.slice(i + 1).map((lower) => [higher, lower] as const),
	);

	it.each(lowerPairs)("%s can do everything %s can", (higher, lower) => {
		for (const role of [MEMBER, REVIEWER])
			for (const { area, action } of ALL_ACTIONS)
				for (const ctx of contexts(lower))
					if (can(role, area, action, ctx))
						expect(can(role, area, action, { ...ctx, grant: higher })).toBe(true);
	});

	it("the organization role stays the ceiling: a reviewer manages nothing", () => {
		for (const { area, action } of ALL_ACTIONS)
			for (const ctx of contexts(GrantRole.MANAGER))
				expect(can(REVIEWER, area, action, ctx), `${area}.${action}`).toBe(
					can(REVIEWER, area, action, { ...ctx, grant: GrantRole.REVIEWER }),
				);
	});

	it("an editor does what a manager does, but hands out no access", () => {
		const people: Area[] = ["grant", "invitation", "inviteLink"];
		for (const { area, action } of ALL_ACTIONS)
			for (const ctx of contexts(GrantRole.EDITOR))
				expect(can(MEMBER, area, action, ctx), `${area}.${action}`).toBe(
					!people.includes(area) && can(MEMBER, area, action, { ...ctx, grant: GrantRole.MANAGER }),
				);
	});

	it("a viewer only reads", () => {
		for (const { area, action } of ALL_ACTIONS)
			for (const ctx of contexts(GrantRole.VIEWER))
				// Beyond what needs no grant at all (creating a project)
				if (can(MEMBER, area, action, ctx) && !can(MEMBER, area, action, { ...ctx, grant: null }))
					expect(action, area).toBe("read");
		expect(can(MEMBER, "export", "read", { grant: GrantRole.VIEWER })).toBe(true);
		expect(can(MEMBER, "marker", "create", { grant: GrantRole.VIEWER })).toBe(false);
	});

	it("org-wide roles don't need a grant, creating a project needs none", () => {
		expect(can(ADMIN, "export", "upload", { grant: GrantRole.VIEWER })).toBe(true);
		expect(can(MEMBER, "project", "create", { grant: null })).toBe(true);
	});

	it("which grant roles an organization role can use", () => {
		expect(grantRolesFor(MEMBER)).toEqual(GRANT_ROLES);
		expect(grantRolesFor(REVIEWER)).toEqual([GrantRole.REVIEWER, GrantRole.VIEWER]);
		expect(effectiveGrantRole(GrantRole.MANAGER, REVIEWER)).toBe(GrantRole.REVIEWER);
		expect(effectiveGrantRole(GrantRole.VIEWER, MEMBER)).toBe(GrantRole.VIEWER);
		expect(defaultGrantRole(MEMBER)).toBe(GrantRole.MANAGER);
		expect(GRANT_ROLES.map(inviteRoleFor)).toEqual([MEMBER, MEMBER, REVIEWER, REVIEWER]);
	});
});
