import { describe, expect, it } from "vitest";
import { GrantRole, OrgRole } from "@postpin-io/shared/db/enums";
import {
	ACTIONS,
	INVITE_ROLES,
	ORG_WIDE_ROLES,
	ORG_ROLES,
	ORG_ROLE_LABELS,
	can,
	canChangeCreateProjects,
	canChangeRole,
	canInviteAs,
	canLeave,
	canRemoveMember,
	GRANT_ROLES,
	grantRoleAllows,
	hasRoleOrHigher,
	isLowerGrantRole,
	isOrgWide,
	mayLeaveMarkersIn,
	mayUsePluginsIn,
	orgRoleAllows,
	orgRoleLabel,
	orgRoles,
	suggestedGrantRole,
	toOrgRole,
	type Action,
	type Area,
} from "#lib/roles.ts";

const { OWNER, ADMIN, MEMBER } = OrgRole;

// ─── Expected matrix ────────────────────────────────────────────────────────
// Written out by hand per role, deliberately without inheritance, so that every
// change to the matrix in roles.ts shows up as a diff here.
//
//   all  = allowed (non-org-wide roles still need a grant on the target)
//   own  = only on resources the user created
//   free = allowed without a grant on the target (members: only with canCreateProjects)
//   -    = not allowed

type Rule = "all" | "own" | "free" | "-";
type Matrix = { [A in Area]: { [K in Action<A>]: Rule } };

/** What a member may do through a Reviewer grant: no organization role, a grant role */
const EXPECTED_REVIEWER_GRANT: Matrix = {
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
};

const EXPECTED: Record<OrgRole, Matrix> = {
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

const expected = (role: OrgRole, area: Area, action: string): Rule =>
	(EXPECTED[role][area] as Record<string, Rule>)[action];

/**
 * All combinations of the context flags, plus "no context at all". A grant as manager allows
 * what the organization role does (roles per grant are tested below)
 */
const CONTEXTS = [
	undefined,
	...[false, true].flatMap((canCreateProjects) => [
		{ isOwn: false, grant: null, canCreateProjects },
		{ isOwn: true, grant: null, canCreateProjects },
		{ isOwn: false, grant: GrantRole.MANAGER, canCreateProjects },
		{ isOwn: true, grant: GrantRole.MANAGER, canCreateProjects },
	]),
];

type Context = { isOwn: boolean; grant: GrantRole | null; canCreateProjects?: boolean };

/** What `can()` must answer for a rule, derived from the legend above */
function expectedCan(role: OrgRole, rule: Rule, ctx: Context | undefined) {
	if (rule === "-") return false;
	const isOwn = ctx?.isOwn === true;
	const hasGrant = !!ctx?.grant;
	const grantOk = isOrgWide(role) || (rule === "free" ? ctx?.canCreateProjects === true : hasGrant);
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
		expect(Object.keys(orgRoles).sort()).toEqual(Object.values(OrgRole).sort());
	});

	it("only contains areas and actions that exist in ACTIONS", () => {
		for (const role of ORG_ROLES) {
			for (const [area, rules] of Object.entries(orgRoles[role])) {
				expect(ACTIONS, `${role}: unknown area ${area}`).toHaveProperty(area);
				for (const action of Object.keys(rules ?? {})) {
					expect(ACTIONS[area as Area], `${role}.${area}: unknown action`).toContain(action);
				}
			}
		}
	});
});

describe.each(ORG_ROLES)("%s", (role) => {
	it.each(ALL_ACTIONS)("orgRoleAllows $area.$action", ({ area, action }) => {
		expect(orgRoleAllows(role, area, action)).toBe(expected(role, area, action) !== "-");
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
			expect(can("GUEST" as OrgRole, area, action, { isOwn: true, grant: GrantRole.MANAGER })).toBe(
				false,
			);
			expect(orgRoleAllows("member" as OrgRole, area, action)).toBe(false);
		}
	});

	it("fails closed: truthy non-true context values do not count", () => {
		const ctx = { isOwn: 1, grant: "yes" } as never;
		expect(can(MEMBER, "marker", "read", ctx)).toBe(false);
		expect(can(MEMBER, "marker", "update", { grant: GrantRole.REVIEWER, isOwn: 1 } as never)).toBe(
			false,
		);
		expect(can(MEMBER, "project", "create", { canCreateProjects: 1 } as never)).toBe(false);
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

// ─── Role helpers ──────────────────────────────────────────────────────────────

describe("ORG_ROLES / INVITE_ROLES / ORG_WIDE_ROLES", () => {
	it("lists roles highest first", () => {
		expect(ORG_ROLES).toEqual([OWNER, ADMIN, MEMBER]);
	});

	it("never offers OWNER for invitations", () => {
		expect(INVITE_ROLES).toEqual([ADMIN, MEMBER]);
	});

	it("managers are owner and admin, and they are the org-wide roles", () => {
		expect(ORG_WIDE_ROLES).toEqual([OWNER, ADMIN]);
		expect(ORG_ROLES.filter(isOrgWide)).toEqual([OWNER, ADMIN]);
	});
});

describe("hasRoleOrHigher", () => {
	it.each([
		[OWNER, OWNER, true],
		[OWNER, MEMBER, true],
		[ADMIN, OWNER, false],
		[ADMIN, ADMIN, true],
		[MEMBER, ADMIN, false],
		[MEMBER, MEMBER, true],
	])("%s >= %s → %s", (test, against, result) => {
		expect(hasRoleOrHigher(test, against)).toBe(result);
	});

	it("unknown roles never pass, on either side", () => {
		expect(hasRoleOrHigher("x" as OrgRole, MEMBER)).toBe(false);
		expect(hasRoleOrHigher(OWNER, "x" as OrgRole)).toBe(false);
		expect(hasRoleOrHigher("x" as OrgRole, "x" as OrgRole)).toBe(false);
	});
});

describe("ORG_ROLE_LABELS / orgRoleLabel", () => {
	it("has a label for every role", () => {
		for (const role of Object.values(OrgRole)) expect(ORG_ROLE_LABELS[role]).toBeTruthy();
	});

	it.each([
		[OWNER, "Owner"],
		[MEMBER, "Member"],
		["REVIEWER", "REVIEWER"],
		["member", "member"],
		["something", "something"],
		["", "Unknown"],
		[null, "Unknown"],
		[undefined, "Unknown"],
	])("orgRoleLabel(%j) → %j", (input, label) => {
		expect(orgRoleLabel(input)).toBe(label);
	});

	it("does not resolve Object.prototype keys as labels", () => {
		expect(orgRoleLabel("toString")).toBe("toString");
	});
});

describe("toOrgRole", () => {
	it.each(Object.values(OrgRole))("accepts %s", (role) => {
		expect(toOrgRole(role)).toBe(role);
	});

	it.each(["member", "owner", "Admin", "", "GUEST", null, undefined])("rejects %j", (value) => {
		expect(toOrgRole(value)).toBeNull();
	});
});

// ─── Member management ──────────────────────────────────────────────────────

describe("canInviteAs", () => {
	it.each([
		[OWNER, ADMIN, true],
		[OWNER, MEMBER, true],
		[ADMIN, ADMIN, true],
		[ADMIN, MEMBER, true],
		[MEMBER, MEMBER, true],
		[MEMBER, ADMIN, false],
	])("%s may invite as %s → %s", (actor, role, result) => {
		expect(canInviteAs(actor, role)).toBe(result);
	});

	it.each(ORG_ROLES)("%s may never invite as OWNER", (actor) => {
		expect(canInviteAs(actor, OWNER)).toBe(false);
	});
});

describe("canChangeRole", () => {
	it("a member may change nobody's role", () => {
		const actor = MEMBER;
		for (const target of ORG_ROLES) {
			for (const next of ORG_ROLES) {
				expect(canChangeRole(actor, target, next, 2)).toBe(false);
			}
		}
	});

	it("admin may change roles up to admin, but never touch or create owners", () => {
		expect(canChangeRole(ADMIN, MEMBER, ADMIN, 1)).toBe(true);
		expect(canChangeRole(ADMIN, ADMIN, MEMBER, 1)).toBe(true);
		expect(canChangeRole(ADMIN, MEMBER, OWNER, 1)).toBe(false);
		expect(canChangeRole(ADMIN, OWNER, ADMIN, 2)).toBe(false);
	});

	it("owner may promote to owner and demote other owners", () => {
		expect(canChangeRole(OWNER, ADMIN, OWNER, 1)).toBe(true);
		expect(canChangeRole(OWNER, OWNER, ADMIN, 2)).toBe(true);
	});

	it("the last owner cannot be demoted", () => {
		for (const next of [ADMIN, MEMBER]) {
			expect(canChangeRole(OWNER, OWNER, next, 1)).toBe(false);
			expect(canChangeRole(OWNER, OWNER, next, 0)).toBe(false);
		}
	});

	it("setting an owner to owner again is not a demotion", () => {
		expect(canChangeRole(OWNER, OWNER, OWNER, 1)).toBe(true);
	});
});

describe("canRemoveMember", () => {
	it("a member may remove nobody", () => {
		for (const target of ORG_ROLES) expect(canRemoveMember(MEMBER, target, 2)).toBe(false);
	});

	it("admin may remove up to admin, never an owner", () => {
		expect(canRemoveMember(ADMIN, MEMBER, 1)).toBe(true);
		expect(canRemoveMember(ADMIN, ADMIN, 1)).toBe(true);
		expect(canRemoveMember(ADMIN, OWNER, 3)).toBe(false);
	});

	it("owner may remove an owner unless it is the last one", () => {
		expect(canRemoveMember(OWNER, OWNER, 2)).toBe(true);
		expect(canRemoveMember(OWNER, OWNER, 1)).toBe(false);
		expect(canRemoveMember(OWNER, MEMBER, 1)).toBe(true);
	});
});

describe("canLeave", () => {
	it.each([ADMIN, MEMBER])("%s may always leave", (role) => {
		expect(canLeave(role, 0)).toBe(true);
		expect(canLeave(role, 1)).toBe(true);
	});

	it("an owner may leave only if another owner remains", () => {
		expect(canLeave(OWNER, 1)).toBe(false);
		expect(canLeave(OWNER, 2)).toBe(true);
	});
});

describe("canChangeCreateProjects", () => {
	it("only for members, by who may change their role", () => {
		expect(canChangeCreateProjects(ADMIN, MEMBER)).toBe(true);
		expect(canChangeCreateProjects(OWNER, MEMBER)).toBe(true);
		expect(canChangeCreateProjects(MEMBER, MEMBER)).toBe(false);
		// Owners and admins always may: no switch
		expect(canChangeCreateProjects(OWNER, ADMIN)).toBe(false);
		expect(canChangeCreateProjects(OWNER, OWNER)).toBe(false);
	});
});

describe("mayUsePluginsIn", () => {
	const member = (canCreateProjects: boolean) => ({ role: MEMBER, canCreateProjects });

	it("owners and admins always", () => {
		expect(mayUsePluginsIn({ role: OWNER, canCreateProjects: false }, [])).toBe(true);
		expect(mayUsePluginsIn({ role: ADMIN, canCreateProjects: false }, [])).toBe(true);
	});

	it("members who may start projects, or who edit or manage something", () => {
		expect(mayUsePluginsIn(member(true), [])).toBe(true);
		expect(mayUsePluginsIn(member(false), [GrantRole.EDITOR])).toBe(true);
		expect(mayUsePluginsIn(member(false), [GrantRole.VIEWER, GrantRole.MANAGER])).toBe(true);
	});

	it("not who only reviews or watches", () => {
		expect(mayUsePluginsIn(member(false), [])).toBe(false);
		expect(mayUsePluginsIn(member(false), [GrantRole.REVIEWER, GrantRole.VIEWER])).toBe(false);
	});
});

describe("mayLeaveMarkersIn", () => {
	const member = (canCreateProjects: boolean) => ({ role: MEMBER, canCreateProjects });

	it("owners, admins and who may start projects always", () => {
		expect(mayLeaveMarkersIn({ role: OWNER, canCreateProjects: false }, [])).toBe(true);
		expect(mayLeaveMarkersIn({ role: ADMIN, canCreateProjects: false }, [])).toBe(true);
		expect(mayLeaveMarkersIn(member(true), [])).toBe(true);
	});

	it("members who review, edit or manage something", () => {
		expect(mayLeaveMarkersIn(member(false), [GrantRole.VIEWER, GrantRole.REVIEWER])).toBe(true);
		expect(mayLeaveMarkersIn(member(false), [GrantRole.EDITOR])).toBe(true);
	});

	it("not who only watches, or has no access at all", () => {
		expect(mayLeaveMarkersIn(member(false), [GrantRole.VIEWER])).toBe(false);
		expect(mayLeaveMarkersIn(member(false), [])).toBe(false);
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
		for (const { area, action } of ALL_ACTIONS)
			for (const ctx of contexts(lower))
				if (can(MEMBER, area, action, ctx))
					expect(can(MEMBER, area, action, { ...ctx, grant: higher })).toBe(true);
	});

	it("a manager does what the member role does", () => {
		for (const { area, action } of ALL_ACTIONS)
			for (const ctx of contexts(GrantRole.MANAGER))
				expect(can(MEMBER, area, action, ctx), `${area}.${action}`).toBe(
					expectedCan(MEMBER, expected(MEMBER, area, action), ctx),
				);
	});

	it.each(ALL_ACTIONS)("a reviewer: $area.$action as written out", ({ area, action }) => {
		const rule = (EXPECTED_REVIEWER_GRANT[area] as Record<string, Rule>)[action];
		expect(grantRoleAllows(GrantRole.REVIEWER, area, action)).toBe(rule !== "-");
		for (const ctx of contexts(GrantRole.REVIEWER)) {
			// Creating a project needs no grant: the reviewer grant changes nothing about it
			if (rule === "free") continue;
			expect(can(MEMBER, area, action, ctx), JSON.stringify(ctx)).toBe(
				expectedCan(MEMBER, rule, ctx),
			);
		}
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

	it("org-wide roles don't need a grant; creating a project needs none, but the switch", () => {
		expect(can(ADMIN, "export", "upload", { grant: GrantRole.VIEWER })).toBe(true);
		expect(can(ADMIN, "project", "create")).toBe(true);
		expect(can(MEMBER, "project", "create", { canCreateProjects: true })).toBe(true);
		expect(can(MEMBER, "project", "create", { canCreateProjects: false })).toBe(false);
		expect(can(MEMBER, "project", "create", { grant: GrantRole.MANAGER })).toBe(false);
	});

	it("preselects Editor for the team, Reviewer for everyone else", () => {
		expect(suggestedGrantRole({ canCreateProjects: true })).toBe(GrantRole.EDITOR);
		expect(suggestedGrantRole({ canCreateProjects: false })).toBe(GrantRole.REVIEWER);
	});

	it("tells a lower grant role apart (asked first when it's your own)", () => {
		expect(isLowerGrantRole(GrantRole.EDITOR, GrantRole.MANAGER)).toBe(true);
		expect(isLowerGrantRole(GrantRole.VIEWER, GrantRole.REVIEWER)).toBe(true);
		expect(isLowerGrantRole(GrantRole.MANAGER, GrantRole.MANAGER)).toBe(false);
		expect(isLowerGrantRole(GrantRole.MANAGER, GrantRole.VIEWER)).toBe(false);
	});
});
