import { beforeEach, describe, expect, it, vi } from "vitest";
import { Role } from "@postpin-io/shared/db/enums";
import {
	addGrant,
	getMemberGrants,
	getTargetAccess,
	removeGrant,
	removeInvitationGrant,
} from "#lib/components/sharing/grants.remote.ts";
import { userHue } from "#lib/user-color.ts";
import { prisma } from "../../../../helpers/db.ts";
import { expectStatus } from "../../../../helpers/expect.ts";
import * as f from "../../../../helpers/factories.ts";
import { signIn, signOut } from "../../../../helpers/request-event.ts";
import { acceptInvitation } from "../../../../../src/routes/auth/invite/[id]/invite.remote.ts";
import { auth } from "#lib/server/auth.ts";

const { OWNER, ADMIN, MEMBER, REVIEWER } = Role;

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
		await f.grant(w.reviewer, { timelineId: w.tl1.id });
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
	const kinds = (res: Awaited<ReturnType<typeof getTargetAccess>>) =>
		Object.fromEntries(res.withAccess.map((p) => [p.memberId, p.access.kind]));

	it("project: owners and admins first, then direct grants; the rest are candidates", async () => {
		as(w.owner);
		const res = await getTargetAccess(project(w.projectA));

		expect(res.withAccess.map((p) => p.memberId)).toEqual([w.owner.id, w.admin.id, w.member.id]);
		expect(kinds(res)).toEqual({
			[w.owner.id]: "orgWide",
			[w.admin.id]: "orgWide",
			[w.member.id]: "direct",
		});
		expect(res.withAccess.find((p) => p.memberId === w.member.id)!.canRemove).toBe(true);
		expect(res.withAccess.find((p) => p.memberId === w.owner.id)!.isYou).toBe(true);
		expect(res.candidates.map((p) => p.memberId)).toEqual([w.reviewer.id]);
		expect(res.projectId).toBe(w.projectA.id);
	});

	it("project: who sees only some timelines is listed as partial and can still be added", async () => {
		await f.grant(w.reviewer, { timelineId: w.tl1.id });

		as(w.admin);
		const res = await getTargetAccess(project(w.projectA));
		const reviewer = res.withAccess.find((p) => p.memberId === w.reviewer.id)!;
		expect(reviewer.access).toEqual({ kind: "partial", timelines: ["Cut 1"], exports: [] });
		expect(reviewer.canRemove).toBe(false);
		expect(res.candidates.map((p) => p.memberId)).toEqual([w.reviewer.id]);
	});

	it("timeline: project grants count as via project and are no candidates", async () => {
		await f.grant(w.reviewer, { timelineId: w.tl1.id });
		const extra = await f.createMember(w.org, REVIEWER);

		as(w.admin);
		const res = await getTargetAccess(timeline(w.tl1));

		expect(kinds(res)[w.reviewer.id]).toBe("direct");
		expect(kinds(res)[w.member.id]).toBe("viaProject");
		expect(res.withAccess.find((p) => p.memberId === w.member.id)!.canRemove).toBe(false);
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
		const owner = res.withAccess.find((p) => p.memberId === w.owner.id)!;
		expect(owner.hue).toBe(userHue(w.owner.user.id));
	});

	it("member: canRemove only for grants they created", async () => {
		const mine = await f.grant(w.reviewer, { timelineId: w.tl1.id }, w.member.user);
		const extra = await f.createMember(w.org, REVIEWER);
		await f.grant(extra, { timelineId: w.tl1.id }, w.admin.user);

		as(w.member);
		const res = await getTargetAccess(timeline(w.tl1));
		const reviewer = res.withAccess.find((p) => p.memberId === w.reviewer.id)!;
		expect(reviewer.access).toEqual({ kind: "direct", grantId: mine.id });
		expect(reviewer.canRemove).toBe(true);
		expect(res.withAccess.find((p) => p.memberId === extra.id)!.canRemove).toBe(false);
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

	it("timeline: who has only some of its exports is partial", async () => {
		await f.grant(w.reviewer, { exportId: w.exp1.id });
		as(w.admin);
		const res = await getTargetAccess(timeline(w.tl1));
		const reviewer = res.withAccess.find((p) => p.memberId === w.reviewer.id)!;
		expect(reviewer.access).toEqual({ kind: "partial", timelines: [], exports: ["v1"] });
		expect(res.partOf).toBe(2);
	});

	it("never lists members of another org", async () => {
		as(w.owner);
		const res = await getTargetAccess(project(w.projectB));
		const ids = [...res.withAccess, ...res.candidates].map((p) => p.memberId);
		expect(ids).not.toContain(w.otherMember.id);
		expect(ids).not.toContain(w.otherOwner.id);
		expect(res.candidates.map((p) => p.memberId).sort()).toEqual(
			[w.member.id, w.reviewer.id].sort(),
		);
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
			data: { invitationId: wider.id, projectId: w.projectA.id },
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
		const listed = res.withAccess.find((p) => p.ref.id === here.id)!;
		expect(listed).toMatchObject({
			ref: { type: "invitation", id: here.id },
			name: "here@test.local",
			hue: null,
			access: { kind: "direct" },
			canRemove: true,
			pending: { expired: false, canResend: true },
		});
		expect(res.candidates.find((p) => p.ref.id === elsewhere.id)).toMatchObject({
			access: null,
			pending: { expired: true, canResend: false },
		});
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

describe("getMemberGrants", () => {
	it("admin sees every grant with a label", async () => {
		await f.grant(w.reviewer, { projectId: w.projectB.id });
		await f.grant(w.reviewer, { timelineId: w.tl1.id });

		as(w.admin);
		const res = await getMemberGrants(w.reviewer.id);
		// same createdAt is possible, so compare without order
		expect(res.map(({ label, kind, canDelete }) => ({ label, kind, canDelete }))).toEqual(
			expect.arrayContaining([
				{ label: "Beta", kind: "project", canDelete: true },
				{ label: "Alpha › Cut 1", kind: "timeline", canDelete: true },
			]),
		);
		expect(res).toHaveLength(2);
	});

	it("member sees only grants inside what they can access, deletable only when own", async () => {
		const own = await f.grant(w.reviewer, { timelineId: w.tl1.id }, w.member.user);
		const foreign = await f.grant(w.reviewer, { timelineId: w.tl2.id }, w.admin.user);
		await f.grant(w.reviewer, { projectId: w.projectB.id }, w.admin.user);

		as(w.member);
		const res = await getMemberGrants(w.reviewer.id);
		expect(res.map((g) => g.id).sort()).toEqual([own.id, foreign.id].sort());
		expect(res.find((g) => g.id === own.id)!.canDelete).toBe(true);
		expect(res.find((g) => g.id === foreign.id)!.canDelete).toBe(false);
	});

	it("reviewer may look but not delete", async () => {
		await f.grant(w.reviewer, { projectId: w.projectA.id });
		as(w.reviewer);
		const res = await getMemberGrants(w.member.id);
		expect(res).toHaveLength(1);
		expect(res[0].canDelete).toBe(false);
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
