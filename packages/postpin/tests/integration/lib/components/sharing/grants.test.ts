import { beforeEach, describe, expect, it, vi } from "vitest";
import { GrantRole } from "@postpin-io/shared/db/enums";
import { Persona } from "../../../../helpers/persona.ts";
import {
	addGrant,
	exceptFromGrant,
	getGrantPlaces,
	getMemberGrants,
	getTargetAccess,
	limitGrant,
	removeGrant,
	removeGrants,
	removeInvitationGrant,
	setGrantRole,
} from "#lib/components/sharing/grants.remote.ts";
import { authorize } from "#lib/server/org-access.ts";
import { inviteMember } from "../../../../../src/routes/(root)/organizations/[organization]/settings/members/members.remote.ts";
import { userHue } from "#lib/user-color.ts";
import { prisma } from "../../../../helpers/db.ts";
import { expectStatus } from "../../../../helpers/expect.ts";
import * as f from "../../../../helpers/factories.ts";
import { signIn, signOut } from "../../../../helpers/request-event.ts";
import { acceptInvitation } from "../../../../../src/routes/auth/invite/[id]/invite.remote.ts";
import { auth } from "#lib/server/auth.ts";

const { OWNER, ADMIN, MEMBER, REVIEWER } = Persona;

/**
 * Org with owner, admin, a member granted project A, and an ungranted reviewer.
 * Project A has two timelines. A second org exists to test isolation.
 */
async function world() {
	const org = await f.createOrg();
	const other = await f.createOrg();

	const owner = await f.createMember(org, OWNER);
	const admin = await f.createMember(org, ADMIN);
	const member = await f.createMember(org, MEMBER);
	const reviewer = await f.createMember(org, REVIEWER);

	const projectA = await f.createProject(org, { name: "Alpha" });
	const projectB = await f.createProject(org, { name: "Beta" });
	const tl1 = await f.createTimeline(projectA, { name: "Cut 1" });
	const tl2 = await f.createTimeline(projectA, { name: "Cut 2" });
	const tlB = await f.createTimeline(projectB);
	const exp1 = await f.createExport(tl1, { name: "v1" });
	const exp1b = await f.createExport(tl1, { name: "v2" });

	await f.grant(member, { projectId: projectA.id }, owner.user);

	const otherOwner = await f.createMember(other, OWNER);
	const otherMember = await f.createMember(other, MEMBER);
	const otherProject = await f.createProject(other);
	const otherTimeline = await f.createTimeline(otherProject);

	return {
		org,
		other,
		owner,
		admin,
		member,
		reviewer,
		projectA,
		projectB,
		tl1,
		tl2,
		tlB,
		exp1,
		exp1b,
		otherOwner,
		otherMember,
		otherProject,
		otherTimeline,
	};
}

let w: Awaited<ReturnType<typeof world>>;

beforeEach(async () => {
	w = await world();
	// acceptInvitation switches the session's organization through better-auth
	const spy = vi.spyOn(auth.api, "setActiveOrganization").mockResolvedValue(null as never);
	return () => spy.mockRestore();
});

const as = (m: { user: { id: string; email: string; name: string } }, orgId = w.org.id) =>
	signIn(m.user, orgId);

const grantsOf = (memberId: string) =>
	prisma.memberGrant.findMany({ where: { memberId }, orderBy: { createdAt: "asc" } });

const project = (p: { id: string }) => ({ type: "project" as const, id: p.id });
const timeline = (t: { id: string }) => ({ type: "timeline" as const, id: t.id });
const exp = (e: { id: string }) => ({ type: "export" as const, id: e.id });

// ─── addGrant ───────────────────────────────────────────────────────────────

describe("addGrant", () => {
	it("401 when not signed in", async () => {
		signOut();
		await expectStatus(
			addGrant({ person: { type: "member", id: w.reviewer.id }, target: project(w.projectA) }),
			401,
		);
	});

	it("admin grants a project", async () => {
		as(w.admin);
		await addGrant({ person: { type: "member", id: w.reviewer.id }, target: project(w.projectA) });
		const grants = await grantsOf(w.reviewer.id);
		expect(grants).toHaveLength(1);
		expect(grants[0]).toMatchObject({
			projectId: w.projectA.id,
			timelineId: null,
			createdById: w.admin.user.id,
		});
	});

	it("admin grants a timeline", async () => {
		as(w.admin);
		await addGrant({ person: { type: "member", id: w.reviewer.id }, target: timeline(w.tl1) });
		expect(await grantsOf(w.reviewer.id)).toMatchObject([
			{ timelineId: w.tl1.id, projectId: null },
		]);
	});

	it("a project grant replaces timeline grants inside that project only", async () => {
		await f.grant(w.reviewer, { timelineId: w.tl1.id });
		await f.grant(w.reviewer, { timelineId: w.tl2.id });
		await f.grant(w.reviewer, { timelineId: w.tlB.id });

		as(w.admin);
		await addGrant({ person: { type: "member", id: w.reviewer.id }, target: project(w.projectA) });

		const grants = await grantsOf(w.reviewer.id);
		expect(grants.map((g) => g.projectId ?? g.timelineId).sort()).toEqual(
			[w.projectA.id, w.tlB.id].sort(),
		);
	});

	it("is idempotent", async () => {
		as(w.admin);
		await addGrant({ person: { type: "member", id: w.reviewer.id }, target: project(w.projectA) });
		await addGrant({ person: { type: "member", id: w.reviewer.id }, target: project(w.projectA) });
		await addGrant({ person: { type: "member", id: w.reviewer.id }, target: timeline(w.tlB) });
		await addGrant({ person: { type: "member", id: w.reviewer.id }, target: timeline(w.tlB) });
		expect(await grantsOf(w.reviewer.id)).toHaveLength(2);
	});

	it("400 for a timeline the grantee already has through its project", async () => {
		as(w.admin);
		await expectStatus(
			addGrant({ person: { type: "member", id: w.member.id }, target: timeline(w.tl1) }),
			400,
		);
		expect(await grantsOf(w.member.id)).toHaveLength(1);
	});

	it.each([OWNER, ADMIN])("400 for a grantee who is %s", async (role) => {
		const grantee = await f.createMember(w.org, role);
		as(w.owner);
		await expectStatus(
			addGrant({ person: { type: "member", id: grantee.id }, target: project(w.projectA) }),
			400,
		);
		expect(await grantsOf(grantee.id)).toHaveLength(0);
	});

	it("member with a project grant may grant it and its timelines to colleagues", async () => {
		as(w.member);
		await addGrant({ person: { type: "member", id: w.reviewer.id }, target: timeline(w.tl2) });
		expect(await grantsOf(w.reviewer.id)).toMatchObject([
			{ timelineId: w.tl2.id, createdById: w.member.user.id },
		]);
	});

	it("member cannot grant a project they have no grant on", async () => {
		as(w.member);
		await expectStatus(
			addGrant({ person: { type: "member", id: w.reviewer.id }, target: project(w.projectB) }),
			404,
		);
		await expectStatus(
			addGrant({ person: { type: "member", id: w.reviewer.id }, target: timeline(w.tlB) }),
			404,
		);
		expect(await grantsOf(w.reviewer.id)).toHaveLength(0);
	});

	it("member with only a timeline grant cannot grant the whole project", async () => {
		await f.grant(w.reviewer, { timelineId: w.tl1.id }, undefined, GrantRole.MANAGER);
		await prisma.member.update({ where: { id: w.reviewer.id }, data: { role: MEMBER } });
		const grantee = await f.createMember(w.org, REVIEWER);
		as(w.reviewer);
		// can see the project via the timeline grant → 403, not 404
		await expectStatus(
			addGrant({ person: { type: "member", id: grantee.id }, target: project(w.projectA) }),
			403,
		);
		// but the timeline itself is fine
		await addGrant({ person: { type: "member", id: grantee.id }, target: timeline(w.tl1) });
		expect(await grantsOf(grantee.id)).toMatchObject([{ timelineId: w.tl1.id }]);
	});

	it("reviewer cannot grant", async () => {
		await f.grant(w.reviewer, { projectId: w.projectA.id });
		const grantee = await f.createMember(w.org, REVIEWER);
		as(w.reviewer);
		await expectStatus(
			addGrant({ person: { type: "member", id: grantee.id }, target: project(w.projectA) }),
			403,
		);
	});

	it("404 for a grantee of another org", async () => {
		as(w.owner);
		await expectStatus(
			addGrant({ person: { type: "member", id: w.otherMember.id }, target: project(w.projectA) }),
			404,
		);
		expect(await grantsOf(w.otherMember.id)).toHaveLength(0);
	});

	it("404 for a target in another org, also for a grantee there", async () => {
		as(w.owner);
		await expectStatus(
			addGrant({ person: { type: "member", id: w.reviewer.id }, target: project(w.otherProject) }),
			404,
		);
		await expectStatus(
			addGrant({
				person: { type: "member", id: w.otherMember.id },
				target: timeline(w.otherTimeline),
			}),
			404,
		);
		expect(await prisma.memberGrant.count()).toBe(1);
	});

	it("404 for an unknown member", async () => {
		as(w.owner);
		await expectStatus(
			addGrant({ person: { type: "member", id: "nope" }, target: project(w.projectA) }),
			404,
		);
	});

	it("grants a single export", async () => {
		as(w.admin);
		await addGrant({ person: { type: "member", id: w.reviewer.id }, target: exp(w.exp1) });
		expect((await grantsOf(w.reviewer.id)).map((g) => g.exportId)).toEqual([w.exp1.id]);
	});

	it("400 for an export the grantee has through its timeline or project", async () => {
		as(w.admin);
		// member has project A
		await expectStatus(
			addGrant({ person: { type: "member", id: w.member.id }, target: exp(w.exp1) }),
			400,
		);
		await f.grant(w.reviewer, { timelineId: w.tl1.id });
		await expectStatus(
			addGrant({ person: { type: "member", id: w.reviewer.id }, target: exp(w.exp1) }),
			400,
		);
	});

	it("a member with just an export grant may add others to it, not to its timeline", async () => {
		const m = await f.createMember(w.org, MEMBER);
		await f.grant(m, { exportId: w.exp1.id });
		as(m);
		await addGrant({ person: { type: "member", id: w.reviewer.id }, target: exp(w.exp1) });
		await expectStatus(
			addGrant({ person: { type: "member", id: w.reviewer.id }, target: timeline(w.tl1) }),
			404,
		);
	});

	it("400 for an unknown target type", async () => {
		as(w.owner);
		await expectStatus(
			addGrant({
				person: { type: "member", id: w.reviewer.id },
				target: { type: "marker", id: "x" } as never,
			}),
			400,
		);
	});
});

// ─── removeGrant ────────────────────────────────────────────────────────────

describe("removeGrant", () => {
	it("admin removes any grant", async () => {
		const g = await f.grant(w.reviewer, { projectId: w.projectA.id }, w.member.user);
		as(w.admin);
		await removeGrant(g.id);
		expect(await grantsOf(w.reviewer.id)).toHaveLength(0);
	});

	it("member removes a grant they created", async () => {
		const g = await f.grant(w.reviewer, { timelineId: w.tl1.id }, w.member.user);
		as(w.member);
		await removeGrant(g.id);
		expect(await grantsOf(w.reviewer.id)).toHaveLength(0);
	});

	it("member cannot remove a grant someone else created", async () => {
		const g = await f.grant(w.reviewer, { timelineId: w.tl1.id }, w.admin.user);
		as(w.member);
		await expectStatus(removeGrant(g.id), 403);
		expect(await grantsOf(w.reviewer.id)).toHaveLength(1);
	});

	it("member cannot remove a grant they created outside their own grants", async () => {
		const g = await f.grant(w.reviewer, { projectId: w.projectB.id }, w.member.user);
		as(w.member);
		await expectStatus(removeGrant(g.id), 403);
		expect(await grantsOf(w.reviewer.id)).toHaveLength(1);
	});

	it("404 for a grant in another org", async () => {
		const g = await f.grant(w.otherMember, { projectId: w.otherProject.id });
		as(w.owner);
		await expectStatus(removeGrant(g.id), 404);
		expect(await grantsOf(w.otherMember.id)).toHaveLength(1);
	});

	it("404 for an unknown grant", async () => {
		as(w.owner);
		await expectStatus(removeGrant("nope"), 404);
	});
});

// ─── getTargetAccess ────────────────────────────────────────────────────────

describe("getTargetAccess", () => {
	type Res = Awaited<ReturnType<typeof getTargetAccess>>;
	const kinds = (res: Res) =>
		Object.fromEntries(res.people.map((p) => [p.memberId ?? p.ref.id, p.access.kind]));
	const of = (res: Res, id: string) => res.people.find((p) => p.ref.id === id)!;
	const itemsOf = (res: Res, id: string) => {
		const access = of(res, id).access;
		if (access.kind !== "partial") throw new Error(`${id} is ${access.kind}, not partial`);
		return access.items;
	};

	it("project: owners and admins first, then direct grants; the rest are candidates", async () => {
		as(w.owner);
		const res = await getTargetAccess(project(w.projectA));

		expect(res.people.map((p) => p.memberId)).toEqual([w.owner.id, w.admin.id, w.member.id]);
		expect(kinds(res)).toEqual({
			[w.owner.id]: "orgWide",
			[w.admin.id]: "orgWide",
			[w.member.id]: "direct",
		});
		expect(of(res, w.member.id).access).toMatchObject({ kind: "direct", canRemove: true });
		expect(of(res, w.owner.id).isYou).toBe(true);
		expect(res.candidates.map((p) => p.memberId)).toEqual([w.reviewer.id]);
		expect(res.projectId).toBe(w.projectA.id);
	});

	it("project: who sees only some timelines is partial with their items, no candidate", async () => {
		const g = await f.grant(w.reviewer, { timelineId: w.tl1.id });

		as(w.admin);
		const res = await getTargetAccess(project(w.projectA));
		expect(itemsOf(res, w.reviewer.id)).toEqual([
			{
				grantId: g.id,
				role: "REVIEWER",
				type: "timeline",
				timelineId: w.tl1.id,
				exportId: null,
				path: ["Cut 1"],
				canRemove: true,
			},
		]);
		// Widened in their own row only, never from the search
		expect(res.candidates).toEqual([]);
	});

	it("order: whole access, then partial, then invitations", async () => {
		const partial = await f.createMember(w.org, MEMBER, await f.createUser({ name: "Aaron" }));
		await f.grant(partial, { exportId: w.exp1.id });
		const invited = await f.createInvitation(w.org, {
			email: "aa@test.local",
			projectId: w.projectA.id,
		});

		as(w.admin);
		const res = await getTargetAccess(project(w.projectA));
		expect(res.people.map((p) => p.ref.id)).toEqual([
			w.owner.id,
			w.admin.id,
			w.member.id,
			partial.id,
			invited.id,
		]);
	});

	it("items in separate branches, each with its own path and grant", async () => {
		const onTl2 = await f.grant(w.reviewer, { timelineId: w.tl2.id });
		const onExp = await f.grant(w.reviewer, { exportId: w.exp1b.id });

		as(w.admin);
		const res = await getTargetAccess(project(w.projectA));
		expect(
			itemsOf(res, w.reviewer.id).map(({ grantId, type, path }) => ({ grantId, type, path })),
		).toEqual([
			{ grantId: onExp.id, type: "export", path: ["Cut 1", "v2"] },
			{ grantId: onTl2.id, type: "timeline", path: ["Cut 2"] },
		]);

		// On the timeline the path starts below it
		const onTimeline = await getTargetAccess(timeline(w.tl1));
		expect(itemsOf(onTimeline, w.reviewer.id).map((i) => i.path)).toEqual([["v2"]]);
	});

	it("every timeline shared on its own is still partial: new ones stay closed", async () => {
		await f.grant(w.reviewer, { timelineId: w.tl1.id });
		await f.grant(w.reviewer, { timelineId: w.tl2.id });

		as(w.admin);
		const res = await getTargetAccess(project(w.projectA));
		expect(itemsOf(res, w.reviewer.id)).toHaveLength(2);
		const added = await f.createTimeline(w.projectA, { name: "Cut 3" });
		expect(kinds(await getTargetAccess(timeline(added)))[w.reviewer.id]).toBeUndefined();
	});

	it("inherited access names the grant it comes from, the same one as where it was given", async () => {
		const grant = await prisma.memberGrant.findFirstOrThrow({
			where: { memberId: w.member.id, projectId: w.projectA.id },
		});
		const onTl1 = await f.createMember(w.org, REVIEWER);
		const tlGrant = await f.grant(onTl1, { timelineId: w.tl1.id });

		as(w.admin);
		const onProject = await getTargetAccess(project(w.projectA));
		expect(of(onProject, w.member.id).access).toMatchObject({ grantId: grant.id });

		const onExport = await getTargetAccess(exp(w.exp1));
		expect(of(onExport, w.member.id).access).toEqual({
			kind: "viaProject",
			grantId: grant.id,
			role: "MANAGER",
			from: { type: "project", id: w.projectA.id, name: "Alpha", canOpen: true },
			canEdit: true,
			// Cut 2, and v2 next to v1
			rest: 2,
		});
		expect(of(onExport, onTl1.id).access).toEqual({
			kind: "viaTimeline",
			grantId: tlGrant.id,
			role: "REVIEWER",
			from: { type: "timeline", id: w.tl1.id, name: "Cut 1", canOpen: true },
			canEdit: true,
			rest: 1,
		});
	});

	it("where it comes from opens only for who may manage access there", async () => {
		await f.grant(w.member, { timelineId: w.tl1.id });
		await prisma.memberGrant.deleteMany({
			where: { memberId: w.member.id, projectId: { not: null } },
		});
		const viaProject = await f.createMember(w.org, REVIEWER);
		await f.grant(viaProject, { projectId: w.projectA.id });

		as(w.member);
		const res = await getTargetAccess(timeline(w.tl1));
		expect(of(res, viaProject.id).access).toMatchObject({
			kind: "viaProject",
			from: { type: "project", canOpen: false },
		});
	});

	it("timeline: project grants count as via project and are no candidates", async () => {
		await f.grant(w.reviewer, { timelineId: w.tl1.id });
		const extra = await f.createMember(w.org, REVIEWER);

		as(w.admin);
		const res = await getTargetAccess(timeline(w.tl1));

		expect(kinds(res)[w.reviewer.id]).toBe("direct");
		expect(kinds(res)[w.member.id]).toBe("viaProject");
		expect(res.candidates.map((p) => p.memberId)).toEqual([extra.id]);
	});

	it("a grant on a sibling timeline gives no access", async () => {
		await f.grant(w.reviewer, { timelineId: w.tl2.id });

		as(w.admin);
		const res = await getTargetAccess(timeline(w.tl1));
		expect(kinds(res)[w.reviewer.id]).toBeUndefined();
		expect(res.candidates.map((p) => p.memberId)).toContain(w.reviewer.id);
	});

	it("everyone comes with the color of their account", async () => {
		as(w.owner);
		const res = await getTargetAccess(project(w.projectA));
		expect(of(res, w.owner.id).hue).toBe(userHue(w.owner.user.id));
	});

	it("member: canRemove only for grants they created, also on items", async () => {
		const mine = await f.grant(w.reviewer, { timelineId: w.tl1.id }, w.member.user);
		const extra = await f.createMember(w.org, REVIEWER);
		await f.grant(extra, { timelineId: w.tl1.id }, w.admin.user);
		const item = await f.grant(extra, { exportId: w.exp1.id }, w.member.user);

		as(w.member);
		const res = await getTargetAccess(timeline(w.tl1));
		expect(of(res, w.reviewer.id).access).toEqual({
			kind: "direct",
			grantId: mine.id,
			role: "REVIEWER",
			canRemove: true,
		});
		expect(of(res, extra.id).access).toMatchObject({ kind: "direct", canRemove: false });

		await prisma.memberGrant.deleteMany({ where: { memberId: extra.id, timelineId: w.tl1.id } });
		await f.grant(extra, { exportId: w.exp1b.id }, w.admin.user);
		const partial = await getTargetAccess(timeline(w.tl1));
		expect(itemsOf(partial, extra.id).map((i) => [i.grantId === item.id, i.canRemove])).toEqual([
			[true, true],
			[false, false],
		]);
	});

	it("member without a grant gets 404, reviewer with one 403", async () => {
		as(w.member);
		await expectStatus(getTargetAccess(project(w.projectB)), 404);

		await f.grant(w.reviewer, { projectId: w.projectB.id });
		as(w.reviewer);
		await expectStatus(getTargetAccess(project(w.projectB)), 403);
	});

	it("404 for a target of another org", async () => {
		as(w.owner);
		await expectStatus(getTargetAccess(project(w.otherProject)), 404);
	});

	it("export: direct, via timeline, via project; other versions don't count", async () => {
		const viaTimeline = await f.createMember(w.org, REVIEWER);
		await f.grant(viaTimeline, { timelineId: w.tl1.id });
		const direct = await f.createMember(w.org, REVIEWER);
		await f.grant(direct, { exportId: w.exp1.id });
		await f.grant(w.reviewer, { exportId: w.exp1b.id });

		as(w.admin);
		const res = await getTargetAccess(exp(w.exp1));
		expect(kinds(res)).toEqual({
			[w.owner.id]: "orgWide",
			[w.admin.id]: "orgWide",
			[w.member.id]: "viaProject",
			[viaTimeline.id]: "viaTimeline",
			[direct.id]: "direct",
		});
		expect(res.timelineId).toBe(w.tl1.id);
		expect(res.candidates.map((p) => p.memberId)).toEqual([w.reviewer.id]);
	});

	it("never lists members of another org", async () => {
		as(w.owner);
		const res = await getTargetAccess(project(w.projectB));
		const ids = [...res.people, ...res.candidates].map((p) => p.memberId);
		expect(ids).not.toContain(w.otherMember.id);
		expect(ids).not.toContain(w.otherOwner.id);
		expect(res.candidates.map((p) => p.memberId).sort()).toEqual(
			[w.member.id, w.reviewer.id].sort(),
		);
	});
});

// ─── Roles per grant ────────────────────────────────────────────────────────

describe("roles per grant", () => {
	const roleOf = async (id: string) =>
		(await prisma.memberGrant.findUniqueOrThrow({ where: { id } })).role;

	it("addGrant: the role picked, by default Editor for the team, Reviewer for everyone else", async () => {
		const editor = await f.createMember(w.org, MEMBER);
		as(w.admin);
		const picked = await addGrant({
			person: { type: "member", id: editor.id },
			target: timeline(w.tl1),
			role: GrantRole.EDITOR,
		});
		expect(await roleOf(picked.grantId!)).toBe(GrantRole.EDITOR);
		const byDefault = await addGrant({
			person: { type: "member", id: w.reviewer.id },
			target: timeline(w.tl1),
		});
		expect(await roleOf(byDefault.grantId!)).toBe(GrantRole.REVIEWER);
		const team = await addGrant({
			person: { type: "member", id: editor.id },
			target: timeline(w.tl2),
		});
		expect(await roleOf(team.grantId!)).toBe(GrantRole.EDITOR);
	});

	it("any role for anyone: who can't start projects may still edit or manage", async () => {
		as(w.admin);
		const { grantId } = await addGrant({
			person: { type: "member", id: w.reviewer.id },
			target: timeline(w.tl1),
			role: GrantRole.EDITOR,
		});
		expect(await roleOf(grantId!)).toBe(GrantRole.EDITOR);
		await setGrantRole({ grant: { type: "member", id: grantId! }, role: GrantRole.MANAGER });
		expect(await roleOf(grantId!)).toBe(GrantRole.MANAGER);
	});

	it("an editor uploads and edits, but adds nobody", async () => {
		const editor = await f.createMember(w.org, MEMBER);
		await f.grant(editor, { projectId: w.projectB.id }, undefined, GrantRole.EDITOR);
		as(editor);
		await expectStatus(
			addGrant({ person: { type: "member", id: w.reviewer.id }, target: project(w.projectB) }),
			403,
		);
		await expectStatus(getTargetAccess(project(w.projectB)), 403);
	});

	it("a viewer adds no markers, a reviewer does", async () => {
		const viewer = await f.createMember(w.org, REVIEWER);
		await f.grant(viewer, { exportId: w.exp1.id }, undefined, GrantRole.VIEWER);
		as(viewer);
		await expectStatus(authorize("marker", "create", { type: "export", id: w.exp1.id }), 403);
		await authorize("export", "read", { type: "export", id: w.exp1.id });

		await prisma.memberGrant.updateMany({
			where: { memberId: viewer.id },
			data: { role: GrantRole.REVIEWER },
		});
		await authorize("marker", "create", { type: "export", id: w.exp1.id });
	});

	it("a manager grant manages, whether or not they may start projects", async () => {
		await f.grant(w.reviewer, { projectId: w.projectB.id }, undefined, GrantRole.MANAGER);
		as(w.reviewer);
		await authorize("timeline", "create", { type: "project", id: w.projectB.id });
		await getTargetAccess(project(w.projectB));
	});

	it("setGrantRole: as taking it back, managers what they gave, admins all", async () => {
		const editor = await f.createMember(w.org, MEMBER);
		const mine = await f.grant(editor, { timelineId: w.tl1.id }, w.member.user);
		const theirs = await f.grant(editor, { timelineId: w.tl2.id }, w.admin.user);

		as(w.member);
		await setGrantRole({ grant: { type: "member", id: mine.id }, role: GrantRole.VIEWER });
		expect(await roleOf(mine.id)).toBe(GrantRole.VIEWER);
		await expectStatus(
			setGrantRole({ grant: { type: "member", id: theirs.id }, role: GrantRole.VIEWER }),
			403,
		);

		as(w.admin);
		await setGrantRole({ grant: { type: "member", id: theirs.id }, role: GrantRole.EDITOR });
		expect(await roleOf(theirs.id)).toBe(GrantRole.EDITOR);
	});

	it("an invitation's grant has a role, and keeps it on joining", async () => {
		const invitee = await f.createUser();
		as(w.member);
		const { grantId } = await inviteMember({
			email: invitee.email,
			role: MEMBER,
			target: { type: "timeline", id: w.tl1.id },
			grantRole: GrantRole.VIEWER,
		});
		const inv = await prisma.invitation.findFirstOrThrow({ where: { email: invitee.email } });
		expect((await prisma.invitationGrant.findUniqueOrThrow({ where: { id: grantId! } })).role).toBe(
			GrantRole.VIEWER,
		);

		signIn(invitee);
		await acceptInvitation(inv.id);
		const member = await prisma.member.findFirstOrThrow({ where: { userId: invitee.id } });
		const [grant] = await prisma.memberGrant.findMany({ where: { memberId: member.id } });
		expect(grant!.role).toBe(GrantRole.VIEWER);
	});

	it("the list shows the role given, and who may start projects", async () => {
		const g = await f.grant(w.reviewer, { timelineId: w.tl1.id }, undefined, GrantRole.MANAGER);
		as(w.admin);
		const res = await getTargetAccess(timeline(w.tl1));
		const person = res.people.find((p) => p.memberId === w.reviewer.id)!;
		expect(person).toMatchObject({ canCreateProjects: false });
		expect(person.access).toMatchObject({ grantId: g.id, role: "MANAGER" });
	});
});

// ─── removeGrants ───────────────────────────────────────────────────────────

describe("removeGrants: all items of someone at once", () => {
	const grantsOf = (memberId: string) => prisma.memberGrant.findMany({ where: { memberId } });

	it("removes them all", async () => {
		const a = await f.grant(w.reviewer, { timelineId: w.tl1.id }, w.member.user);
		const b = await f.grant(w.reviewer, { exportId: w.exp1.id }, w.member.user);
		await f.grant(w.reviewer, { projectId: w.projectB.id });

		as(w.member);
		await removeGrants([
			{ type: "member", id: a.id },
			{ type: "member", id: b.id },
		]);
		expect((await grantsOf(w.reviewer.id)).map((g) => g.projectId)).toEqual([w.projectB.id]);
	});

	it("none when one of them may not be removed", async () => {
		const mine = await f.grant(w.reviewer, { timelineId: w.tl1.id }, w.member.user);
		const theirs = await f.grant(w.reviewer, { timelineId: w.tl2.id }, w.admin.user);

		as(w.member);
		await expectStatus(
			removeGrants([
				{ type: "member", id: mine.id },
				{ type: "member", id: theirs.id },
			]),
			403,
		);
		expect(await grantsOf(w.reviewer.id)).toHaveLength(2);
	});

	it("an invitation's items: its last one gone, the invitation is canceled", async () => {
		const inv = await f.createInvitation(w.org, {
			timelineId: w.tl1.id,
			inviter: w.member.user,
		});
		as(w.member);
		await addGrant({ person: { type: "invitation", id: inv.id }, target: timeline(w.tl2) });
		const grants = await prisma.invitationGrant.findMany({ where: { invitationId: inv.id } });
		expect(grants).toHaveLength(2);

		await removeGrants(grants.map((g) => ({ type: "invitation" as const, id: g.id })));
		const after = await prisma.invitation.findUniqueOrThrow({ where: { id: inv.id } });
		expect(after.status).toBe("canceled");
	});

	it("404 for a grant of another org, and nothing goes", async () => {
		const mine = await f.grant(w.reviewer, { timelineId: w.tl1.id });
		const foreign = await f.grant(w.otherMember, { projectId: w.otherProject.id });
		as(w.owner);
		await expectStatus(
			removeGrants([
				{ type: "member", id: mine.id },
				{ type: "member", id: foreign.id },
			]),
			404,
		);
		expect(await grantsOf(w.reviewer.id)).toHaveLength(1);
	});
});

// ─── Widening ───────────────────────────────────────────────────────────────

describe("addGrant: giving someone with items the whole thing", () => {
	it("returns the new grant, which replaces the items inside", async () => {
		await f.grant(w.reviewer, { timelineId: w.tl1.id });
		await f.grant(w.reviewer, { exportId: w.exp1b.id });
		await f.grant(w.reviewer, { projectId: w.projectB.id });

		as(w.admin);
		const { grantId } = await addGrant({
			person: { type: "member", id: w.reviewer.id },
			target: project(w.projectA),
		});
		const grants = await prisma.memberGrant.findMany({ where: { memberId: w.reviewer.id } });
		expect(grants.map((g) => g.projectId).sort()).toEqual([w.projectA.id, w.projectB.id].sort());
		expect(grants.find((g) => g.projectId === w.projectA.id)!.id).toBe(grantId);

		const res = await getTargetAccess(project(w.projectA));
		expect(res.people.find((p) => p.memberId === w.reviewer.id)!.access).toMatchObject({
			kind: "direct",
			grantId,
		});
	});
});

// ─── Pending invitations ────────────────────────────────────────────────────

describe("access for people invited who haven't joined yet", () => {
	const invited = (id: string) => ({ type: "invitation" as const, id });
	const grantsOf = (invitationId: string) =>
		prisma.invitationGrant.findMany({ where: { invitationId }, orderBy: { createdAt: "asc" } });
	const status = async (id: string) =>
		(await prisma.invitation.findUniqueOrThrow({ where: { id } })).status;

	it("adds a project, timeline or export to their invitation", async () => {
		const inv = await f.createInvitation(w.org, { role: REVIEWER, projectId: w.projectB.id });
		as(w.member);
		await addGrant({ person: invited(inv.id), target: exp(w.exp1) });
		await addGrant({ person: invited(inv.id), target: timeline(w.tl2) });
		const grants = await grantsOf(inv.id);
		expect(grants.map((g) => g.projectId ?? g.timelineId ?? g.exportId)).toEqual([
			w.projectB.id,
			w.exp1.id,
			w.tl2.id,
		]);
		expect(grants.at(-1)!.createdById).toBe(w.member.user.id);
	});

	it("wider access replaces what it covers, the invitation stays", async () => {
		const inv = await f.createInvitation(w.org, { role: REVIEWER, exportId: w.exp1.id });
		as(w.admin);
		await addGrant({ person: invited(inv.id), target: timeline(w.tl1) });
		expect((await grantsOf(inv.id)).map((g) => g.timelineId)).toEqual([w.tl1.id]);
		await expectStatus(addGrant({ person: invited(inv.id), target: exp(w.exp1b) }), 400);

		await addGrant({ person: invited(inv.id), target: timeline(w.tl2) });
		await addGrant({ person: invited(inv.id), target: project(w.projectA) });
		expect((await grantsOf(inv.id)).map((g) => g.projectId)).toEqual([w.projectA.id]);
		expect(await status(inv.id)).toBe("pending");
	});

	it("404 for an invitation of another org or one no longer pending", async () => {
		const other = await f.createInvitation(w.other, { projectId: w.otherProject.id });
		const used = await f.createInvitation(w.org, { projectId: w.projectA.id });
		await prisma.invitation.update({ where: { id: used.id }, data: { status: "accepted" } });
		as(w.owner);
		await expectStatus(addGrant({ person: invited(other.id), target: project(w.projectA) }), 404);
		await expectStatus(addGrant({ person: invited(used.id), target: project(w.projectB) }), 404);
	});

	it("400 for an invitation as admin: they'll see everything", async () => {
		const inv = await f.createInvitation(w.org, { role: ADMIN });
		as(w.owner);
		await expectStatus(addGrant({ person: invited(inv.id), target: project(w.projectA) }), 400);
	});

	it("taking back the last access cancels an invitation sent for it", async () => {
		const inv = await f.createInvitation(w.org, {
			projectId: w.projectA.id,
			inviter: w.member.user,
		});
		await f.createInvitation(w.org, { email: "keep@test.local" });
		const [grant] = await grantsOf(inv.id);
		as(w.member);
		await removeInvitationGrant(grant!.id);
		expect(await status(inv.id)).toBe("canceled");
	});

	it("an invitation into the organization stays without access", async () => {
		const inv = await f.createInvitation(w.org, { role: REVIEWER });
		as(w.owner);
		await addGrant({ person: invited(inv.id), target: project(w.projectA) });
		const [grant] = await grantsOf(inv.id);
		await removeInvitationGrant(grant!.id);
		expect(await status(inv.id)).toBe("pending");
	});

	it("deleting its project cancels an invitation sent for it, like before", async () => {
		const inv = await f.createInvitation(w.org, { projectId: w.projectB.id });
		const wider = await f.createInvitation(w.org, { projectId: w.projectB.id });
		await prisma.invitationGrant.create({
			data: { invitationId: wider.id, projectId: w.projectA.id, role: "MANAGER" },
		});
		await prisma.project.delete({ where: { id: w.projectB.id } });
		expect(await status(inv.id)).toBe("canceled");
		expect(await status(wider.id)).toBe("pending");
	});

	it("members take back only what they gave", async () => {
		const inv = await f.createInvitation(w.org, {
			projectId: w.projectA.id,
			inviter: w.admin.user,
		});
		const [grant] = await grantsOf(inv.id);
		as(w.member);
		await expectStatus(removeInvitationGrant(grant!.id), 403);
		as(w.admin);
		await removeInvitationGrant(grant!.id);
	});

	it("the access list shows them: with access here, or to add", async () => {
		const here = await f.createInvitation(w.org, {
			email: "here@test.local",
			role: REVIEWER,
			projectId: w.projectA.id,
			inviter: w.member.user,
		});
		const elsewhere = await f.createInvitation(w.org, {
			email: "elsewhere@test.local",
			projectId: w.projectB.id,
		});
		await prisma.invitation.update({
			where: { id: elsewhere.id },
			data: { expiresAt: new Date(Date.now() - 1000) },
		});

		as(w.member);
		const res = await getTargetAccess(project(w.projectA));
		const listed = res.people.find((p) => p.ref.id === here.id)!;
		expect(listed).toMatchObject({
			ref: { type: "invitation", id: here.id },
			name: "here@test.local",
			hue: null,
			access: { kind: "direct", canRemove: true },
			pending: { expired: false, canResend: true },
		});
		expect(res.candidates.find((p) => p.ref.id === elsewhere.id)).toMatchObject({
			access: null,
			pending: { expired: true, canResend: false },
		});
	});

	it("an invitation with several items: partial, after the members, with each item", async () => {
		const inv = await f.createInvitation(w.org, {
			email: "agency@test.local",
			role: REVIEWER,
			timelineId: w.tl2.id,
			inviter: w.member.user,
		});
		as(w.member);
		await addGrant({ person: invited(inv.id), target: exp(w.exp1) });
		// Elsewhere: not part of the items here
		await prisma.invitationGrant.create({
			data: { invitationId: inv.id, projectId: w.projectB.id, role: "REVIEWER" },
		});

		const res = await getTargetAccess(project(w.projectA));
		const listed = res.people.at(-1)!;
		expect(listed.ref.id).toBe(inv.id);
		expect(listed.access.kind === "partial" && listed.access.items.map((i) => i.path)).toEqual([
			["Cut 1", "v1"],
			["Cut 2"],
		]);
		expect(res.candidates.map((p) => p.ref.id)).not.toContain(inv.id);
	});

	it("accepting turns all of it into member grants", async () => {
		const invitee = await f.createUser();
		const inv = await f.createInvitation(w.org, {
			email: invitee.email,
			role: REVIEWER,
			projectId: w.projectB.id,
			inviter: w.owner.user,
		});
		as(w.admin);
		await addGrant({ person: invited(inv.id), target: exp(w.exp1) });

		signIn(invitee);
		await acceptInvitation(inv.id);

		const member = await prisma.member.findFirstOrThrow({ where: { userId: invitee.id } });
		const grants = await prisma.memberGrant.findMany({ where: { memberId: member.id } });
		expect(grants.map((g) => g.projectId ?? g.exportId).sort()).toEqual(
			[w.projectB.id, w.exp1.id].sort(),
		);
		expect(grants.find((g) => g.exportId)!.createdById).toBe(w.admin.user.id);
	});
});

// ─── getMemberGrants ────────────────────────────────────────────────────────

describe("limiting access to a whole project or timeline", () => {
	const places = (
		grants: {
			projectId: string | null;
			timelineId: string | null;
			exportId: string | null;
			role: GrantRole;
		}[],
	) => grants.map((g) => [g.projectId ?? g.timelineId ?? g.exportId, g.role]).sort();
	const grantsOf = (memberId: string) => prisma.memberGrant.findMany({ where: { memberId } });
	const mine = (id: string) => ({ type: "member" as const, id });

	it("getGrantPlaces: the timelines of a project by name, the exports of a timeline newest first", async () => {
		const g = await f.grant(w.reviewer, { projectId: w.projectA.id }, w.member.user);
		const t = await f.grant(w.reviewer, { timelineId: w.tlB.id }, w.member.user);
		const v1 = await f.createExport(w.tlB, { name: "v1" });
		const v2 = await f.createExport(w.tlB, { name: "v2" });
		await prisma.export.update({ where: { id: v1.id }, data: { createdAt: new Date(2020, 0, 1) } });

		as(w.admin);
		expect(await getGrantPlaces(mine(g.id))).toEqual({
			type: "project",
			name: "Alpha",
			role: "REVIEWER",
			items: [
				{ type: "timeline", id: w.tl1.id, name: "Cut 1" },
				{ type: "timeline", id: w.tl2.id, name: "Cut 2" },
			],
		});
		expect((await getGrantPlaces(mine(t.id))).items.map((i) => i.id)).toEqual([v2.id, v1.id]);
	});

	it("limitGrant splits the project grant into the timelines kept, each with its role", async () => {
		const tl3 = await f.createTimeline(w.projectA, { name: "Cut 3" });
		const g = await f.grant(
			w.reviewer,
			{ projectId: w.projectA.id },
			w.member.user,
			GrantRole.EDITOR,
		);

		as(w.member);
		await limitGrant({
			grant: mine(g.id),
			keep: [
				{ type: "timeline", id: w.tl1.id, role: GrantRole.EDITOR },
				{ type: "timeline", id: tl3.id, role: GrantRole.VIEWER },
			],
		});
		const after = await grantsOf(w.reviewer.id);
		expect(places(after)).toEqual(
			[
				[w.tl1.id, GrantRole.EDITOR],
				[tl3.id, GrantRole.VIEWER],
			].sort(),
		);
		// Still the member's: they may manage them as before
		expect(after.every((a) => a.createdById === w.member.user.id)).toBe(true);
		// What is added later stays closed
		const res = await getTargetAccess(project(w.projectA));
		expect(res.people.find((p) => p.memberId === w.reviewer.id)!.access.kind).toBe("partial");
	});

	it("limitGrant on a timeline keeps exports; an export of a kept timeline needs no grant", async () => {
		const t = await f.grant(w.reviewer, { timelineId: w.tl1.id });
		as(w.admin);
		await limitGrant({
			grant: mine(t.id),
			keep: [{ type: "export", id: w.exp1b.id, role: GrantRole.REVIEWER }],
		});
		expect(places(await grantsOf(w.reviewer.id))).toEqual([[w.exp1b.id, GrantRole.REVIEWER]]);

		// The factory doesn't replace what a project grant covers, as createGrant does
		await prisma.memberGrant.deleteMany({ where: { memberId: w.reviewer.id } });
		const g = await f.grant(w.reviewer, { projectId: w.projectA.id });
		await limitGrant({
			grant: mine(g.id),
			keep: [
				{ type: "timeline", id: w.tl1.id, role: GrantRole.REVIEWER },
				{ type: "export", id: w.exp1.id, role: GrantRole.EDITOR },
			],
		});
		expect(places(await grantsOf(w.reviewer.id))).toEqual([[w.tl1.id, GrantRole.REVIEWER]]);
	});

	it("400 for a place outside the grant, or a grant on an export; nothing changes", async () => {
		const g = await f.grant(w.reviewer, { projectId: w.projectA.id });
		await f.grant(w.reviewer, { projectId: w.projectB.id });
		const onExport = await f.grant(await f.createMember(w.org, REVIEWER), { exportId: w.exp1.id });

		as(w.admin);
		await expectStatus(
			limitGrant({
				grant: mine(g.id),
				keep: [{ type: "timeline", id: w.tlB.id, role: GrantRole.VIEWER }],
			}),
			400,
		);
		await expectStatus(limitGrant({ grant: mine(onExport.id), keep: [] }), 400);
		expect(await grantsOf(w.reviewer.id)).toHaveLength(2);
	});

	it("only who may change the grant: managers what they gave, admins all", async () => {
		const theirs = await f.grant(w.reviewer, { projectId: w.projectA.id }, w.admin.user);
		as(w.member);
		await expectStatus(limitGrant({ grant: mine(theirs.id), keep: [] }), 403);
		await expectStatus(getGrantPlaces(mine(theirs.id)), 403);
		as(w.reviewer);
		await expectStatus(
			exceptFromGrant({ grant: mine(theirs.id), place: timeline(w.tl1), role: null }),
			403,
		);
		expect(await grantsOf(w.reviewer.id)).toHaveLength(1);
	});

	it("exceptFromGrant takes a timeline out: the others stay at the grant's role", async () => {
		const tl3 = await f.createTimeline(w.projectA);
		const g = await f.grant(
			w.reviewer,
			{ projectId: w.projectA.id },
			w.member.user,
			GrantRole.EDITOR,
		);
		as(w.member);
		await exceptFromGrant({ grant: mine(g.id), place: timeline(w.tl2), role: null });
		expect(places(await grantsOf(w.reviewer.id))).toEqual(
			[
				[w.tl1.id, GrantRole.EDITOR],
				[tl3.id, GrantRole.EDITOR],
			].sort(),
		);
	});

	it("exceptFromGrant gives an export another role: the rest of project and timeline around it", async () => {
		const g = await f.grant(
			w.reviewer,
			{ projectId: w.projectA.id },
			undefined,
			GrantRole.REVIEWER,
		);
		as(w.admin);
		await exceptFromGrant({ grant: mine(g.id), place: exp(w.exp1), role: GrantRole.VIEWER });
		expect(places(await grantsOf(w.reviewer.id))).toEqual(
			[
				[w.tl2.id, GrantRole.REVIEWER],
				[w.exp1b.id, GrantRole.REVIEWER],
				[w.exp1.id, GrantRole.VIEWER],
			].sort(),
		);
	});

	it("exceptFromGrant on the only thing inside removes the access", async () => {
		const g = await f.grant(w.reviewer, { timelineId: w.tlB.id });
		const only = await f.createExport(w.tlB);
		as(w.admin);
		await exceptFromGrant({ grant: mine(g.id), place: exp(only), role: null });
		expect(await grantsOf(w.reviewer.id)).toHaveLength(0);
	});

	it("400 for a place outside the grant", async () => {
		const g = await f.grant(w.reviewer, { timelineId: w.tl1.id });
		as(w.admin);
		await expectStatus(
			exceptFromGrant({ grant: mine(g.id), place: timeline(w.tl1), role: null }),
			400,
		);
		await expectStatus(
			exceptFromGrant({ grant: mine(g.id), place: exp({ id: "nope" }), role: null }),
			400,
		);
		expect(await grantsOf(w.reviewer.id)).toHaveLength(1);
	});

	it("an invitation: split up it stays; its last access gone, it is canceled", async () => {
		const inv = await f.createInvitation(w.org, {
			projectId: w.projectA.id,
			inviter: w.member.user,
		});
		const [g] = await prisma.invitationGrant.findMany({ where: { invitationId: inv.id } });
		as(w.member);
		await exceptFromGrant({
			grant: { type: "invitation", id: g.id },
			place: timeline(w.tl1),
			role: null,
		});
		const left = await prisma.invitationGrant.findMany({ where: { invitationId: inv.id } });
		expect(left.map((l) => l.timelineId)).toEqual([w.tl2.id]);
		expect((await prisma.invitation.findUniqueOrThrow({ where: { id: inv.id } })).status).toBe(
			"pending",
		);

		// A timeline with a single export: taking it out leaves nothing
		const only = await f.createExport(w.tl2);
		await exceptFromGrant({
			grant: { type: "invitation", id: left[0].id },
			place: exp(only),
			role: null,
		});
		expect((await prisma.invitation.findUniqueOrThrow({ where: { id: inv.id } })).status).toBe(
			"canceled",
		);
	});

	it("links they handed out for what they no longer see stop working", async () => {
		const g = await f.grant(
			w.reviewer,
			{ projectId: w.projectA.id },
			w.member.user,
			GrantRole.MANAGER,
		);
		const link = await f.createInviteLink(w.org, {
			projectId: w.projectA.id,
			createdBy: w.reviewer.user,
		});
		as(w.member);
		await exceptFromGrant({ grant: mine(g.id), place: timeline(w.tl2), role: null });
		const after = await prisma.inviteLink.findUniqueOrThrow({ where: { id: link.id } });
		expect(after.token).not.toBe(link.token);
	});
});

describe("getMemberGrants", () => {
	/** Every grant in the tree, flat: [label, role, canEdit] */
	const flat = (res: Awaited<ReturnType<typeof getMemberGrants>>) =>
		res.projects.flatMap((p) => [
			...(p.grant ? [{ id: p.grant.id, label: p.name, canEdit: p.grant.canEdit }] : []),
			...p.timelines.flatMap((t) => [
				...(t.grant
					? [{ id: t.grant.id, label: `${p.name} › ${t.name}`, canEdit: t.grant.canEdit }]
					: []),
				...t.exports.map((e) => ({
					id: e.grant.id,
					label: `${p.name} › ${t.name} › ${e.name}`,
					canEdit: e.grant.canEdit,
				})),
			]),
		]);

	it("admin sees every grant as a tree by project, sorted by name", async () => {
		await f.grant(w.reviewer, { projectId: w.projectB.id });
		await f.grant(w.reviewer, { timelineId: w.tl1.id });
		await f.grant(w.reviewer, { exportId: w.exp1b.id }, w.owner.user, GrantRole.VIEWER);
		await f.grant(w.reviewer, { exportId: w.exp1.id });

		as(w.admin);
		const res = await getMemberGrants(w.reviewer.id);
		expect(res.member).toMatchObject({ role: w.reviewer.role, hue: userHue(w.reviewer.userId) });
		expect(res.projects.map((p) => p.name)).toEqual(["Alpha", "Beta"]);
		const [alpha, beta] = res.projects;
		expect(alpha.grant).toBeNull();
		expect(beta.grant).toMatchObject({ canEdit: true });
		expect(alpha.timelines).toHaveLength(1);
		expect(alpha.timelines[0].grant).not.toBeNull();
		expect(alpha.timelines[0].exports.map((e) => e.name)).toEqual(["v1", "v2"]);
		expect(alpha.timelines[0].exports[1].grant.role).toBe(GrantRole.VIEWER);
	});

	it("member sees only grants inside what they can access, editable only when own", async () => {
		const own = await f.grant(w.reviewer, { timelineId: w.tl1.id }, w.member.user);
		const foreign = await f.grant(w.reviewer, { timelineId: w.tl2.id }, w.admin.user);
		await f.grant(w.reviewer, { projectId: w.projectB.id }, w.admin.user);

		as(w.member);
		const res = flat(await getMemberGrants(w.reviewer.id));
		expect(res.map((g) => g.id).sort()).toEqual([own.id, foreign.id].sort());
		expect(res.find((g) => g.id === own.id)!.canEdit).toBe(true);
		expect(res.find((g) => g.id === foreign.id)!.canEdit).toBe(false);
	});

	it("reviewer may look but not change", async () => {
		await f.grant(w.reviewer, { projectId: w.projectA.id });
		as(w.reviewer);
		const res = flat(await getMemberGrants(w.member.id));
		expect(res).toHaveLength(1);
		expect(res[0]).toMatchObject({ label: "Alpha", canEdit: false });
	});

	it("404 for a member of another org", async () => {
		await f.grant(w.otherMember, { projectId: w.otherProject.id });
		as(w.owner);
		await expectStatus(getMemberGrants(w.otherMember.id), 404);
	});

	it("404 for an unknown member, 401 when signed out", async () => {
		as(w.owner);
		await expectStatus(getMemberGrants("nope"), 404);
		signOut();
		await expectStatus(getMemberGrants(w.member.id), 401);
	});
});
