import { beforeEach, describe, expect, it } from "vitest";
import { Persona } from "../../../../helpers/persona.ts";
import { getProjects } from "../../../../../src/routes/(root)/dashboard/project.remote.ts";
import { contentWorld, signInAs, type ContentWorld } from "../../../../helpers/content-world.ts";
import { prisma } from "../../../../helpers/db.ts";
import { signIn, signOut } from "../../../../helpers/request-event.ts";
import * as f from "../../../../helpers/factories.ts";

const { OWNER, ADMIN, MEMBER, REVIEWER } = Persona;

let w: ContentWorld;

beforeEach(async () => {
	w = await contentWorld();
});

type Result = Awaited<ReturnType<typeof getProjects>>;
const shape = (res: Result) =>
	Object.fromEntries(res.projects.map((p) => [p.id, p.timelines.map((t) => t.id).sort()]));

describe("getProjects", () => {
	it("nothing when signed out", async () => {
		signOut();
		expect(await getProjects()).toEqual({ canCreate: false, projects: [] });
	});

	it("nothing without an active org, or with an org the user isn't in", async () => {
		signIn(w.owner.user, null);
		expect(await getProjects()).toEqual({ canCreate: false, projects: [] });
		signIn(w.owner.user, w.other.id);
		expect(await getProjects()).toEqual({ canCreate: false, projects: [] });
	});

	it.each([OWNER, ADMIN])(
		"%s sees every project of the active org, none of another",
		async (role) => {
			await signInAs(w.org, role);
			const res = await getProjects();
			expect(shape(res)).toEqual({
				[w.projectA.id]: [w.tl1.id, w.tl2.id].sort(),
				[w.projectB.id]: [w.tlB.id],
			});
			expect(res.canCreate).toBe(true);
			expect(res.projects.every((p) => p.canRename && p.canDelete)).toBe(true);
		},
	);

	it.each([MEMBER, REVIEWER])("%s without grants sees nothing", async (role) => {
		await signInAs(w.org, role);
		expect((await getProjects()).projects).toEqual([]);
	});

	it("a member with a project grant sees that project with all timelines", async () => {
		await signInAs(w.org, MEMBER, [{ projectId: w.projectA.id }]);
		const res = await getProjects();
		expect(shape(res)).toEqual({ [w.projectA.id]: [w.tl1.id, w.tl2.id].sort() });
		expect(res.canCreate).toBe(true);
		expect(res.projects.map((p) => [p.canRename, p.canDelete])).toEqual([[true, true]]);
	});

	it("a timeline grant lists the project with only that timeline, without project rights", async () => {
		await signInAs(w.org, MEMBER, [{ timelineId: w.tl1.id }]);
		const res = await getProjects();
		expect(shape(res)).toEqual({ [w.projectA.id]: [w.tl1.id] });
		expect(res.projects.map((p) => [p.canRename, p.canDelete])).toEqual([[false, false]]);
	});

	it("a reviewer may not create, rename or delete projects", async () => {
		await signInAs(w.org, REVIEWER, [{ projectId: w.projectA.id }]);
		const res = await getProjects();
		expect(res.canCreate).toBe(false);
		expect(res.projects.map((p) => [p.canRename, p.canDelete])).toEqual([[false, false]]);
	});

	it("each timeline carries only its newest export", async () => {
		await prisma.export.update({ where: { id: w.exp1.id }, data: { createdAt: new Date(1000) } });
		await prisma.export.update({ where: { id: w.exp1b.id }, data: { createdAt: new Date(2000) } });
		signIn(w.owner.user, w.org.id);
		const res = await getProjects();
		const tl1 = res.projects.flatMap((p) => p.timelines).find((t) => t.id === w.tl1.id)!;
		expect(tl1.exports.map((e) => e.id)).toEqual([w.exp1b.id]);
	});
});

describe("getProjects: the faces on the access button", () => {
	it("faces of who can open the whole project; partial access and invitations not counted", async () => {
		const zoe = await f.createMember(w.org, MEMBER, await f.createUser({ name: "Zoe" }));
		const ann = await f.createMember(w.org, REVIEWER, await f.createUser({ name: "Ann" }));
		await f.grant(zoe, { projectId: w.projectA.id });
		await f.grant(ann, { timelineId: w.tl1.id }); // partial: not on the button
		await f.createInvitation(w.org, { email: "new@test.local", projectId: w.projectA.id });
		await f.createInvitation(w.org, { email: "some@test.local", timelineId: w.tl1.id });
		const admin = await f.createMember(w.org, ADMIN, await f.createUser({ name: "Adam" }));
		signIn(w.owner.user, w.org.id);

		const a = (await getProjects()).projects.find((p) => p.id === w.projectA.id)!;
		// Who was given the project first, then owner and admin
		expect(a.access?.people.map((p) => p.key)).toEqual([
			`member:${zoe.id}`,
			`member:${w.owner.id}`,
			`member:${admin.id}`,
		]);
		expect(a.access).toMatchObject({ count: 3 });
		expect(a.access?.people[0]!.hue).toEqual(expect.any(Number));

		const b = (await getProjects()).projects.find((p) => p.id === w.projectB.id)!;
		expect(b.access).toMatchObject({ count: 2 }); // owner and admin
	});

	it("none for who may not open the access list", async () => {
		await signInAs(w.org, REVIEWER, [{ projectId: w.projectA.id }]);
		expect((await getProjects()).projects.map((p) => p.access)).toEqual([null]);
	});
});
