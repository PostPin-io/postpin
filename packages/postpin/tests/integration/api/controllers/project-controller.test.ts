import { beforeEach, describe, expect, it } from "vitest";
import { GrantRole } from "@postpin-io/shared/db/enums";
import { Persona } from "../../../helpers/persona.ts";
import { ProjectController } from "../../../../src/api/controllers/ProjectController.ts";
import { prisma } from "../../../helpers/db.ts";
import * as f from "../../../helpers/factories.ts";
import {
	expectHttpError,
	expectPluginRoleError,
	hapiRequest,
	signInApi,
} from "../../../helpers/api.ts";
import { apiWorld, signInAs, type ApiWorld } from "../../../helpers/api-world.ts";
import { signOut } from "../../../helpers/request-event.ts";

const { OWNER, ADMIN, MEMBER, REVIEWER } = Persona;

let w: ApiWorld;
const controller = new ProjectController();

beforeEach(async () => {
	w = await apiWorld();
});

const ids = (rows: { id: string }[]) => rows.map((r) => r.id).sort();

describe("getProjects", () => {
	it.each([OWNER, ADMIN])(
		"%s sees every project of the org, with the org attached",
		async (role) => {
			await signInAs(w, role);
			const projects = await controller.getProjects(hapiRequest());
			expect(ids(projects)).toEqual(ids([w.projectA, w.projectB]));
			expect(projects[0]!.organization).toEqual({ id: w.org.id, name: w.org.name });
		},
	);

	it("orders projects by updatedAt, newest first", async () => {
		await prisma.project.update({
			where: { id: w.projectA.id },
			data: { name: "touched", updatedAt: new Date(Date.now() + 1000) },
		});
		await signInApi(w.owner.user, w.org.id);
		const projects = await controller.getProjects(hapiRequest());
		expect(projects.map((p) => p.id)).toEqual([w.projectA.id, w.projectB.id]);
	});

	it("member without grants sees nothing", async () => {
		await signInAs(w, MEMBER);
		expect(await controller.getProjects(hapiRequest())).toEqual([]);
	});

	it("a reviewer in every org gets the plugin role error, also with grants", async () => {
		await signInAs(w, REVIEWER, { projectId: w.projectA.id });
		await expectPluginRoleError(controller.getProjects(hapiRequest()));
	});

	it("leaves out the orgs where the user is a reviewer", async () => {
		const reviewer = await f.createMember(w.org, REVIEWER);
		await f.grant(reviewer, { projectId: w.projectA.id });
		await f.createMember(w.other, ADMIN, reviewer.user);
		await signInApi(reviewer.user, w.org.id);
		expect(ids(await controller.getProjects(hapiRequest()))).toEqual([w.otherProject.id]);
	});

	it("a project grant shows that project only", async () => {
		await signInAs(w, MEMBER, { projectId: w.projectB.id });
		expect(ids(await controller.getProjects(hapiRequest()))).toEqual([w.projectB.id]);
	});

	it("a timeline grant shows the timeline's project", async () => {
		await signInAs(w, MEMBER, { timelineId: w.tl2.id });
		expect(ids(await controller.getProjects(hapiRequest()))).toEqual([w.projectA.id]);
	});

	it("leaves out projects where the member only reviews or watches: the plugins can't work there", async () => {
		const m = await f.createMember(w.org, REVIEWER);
		await f.grant(m, { projectId: w.projectA.id }, undefined, GrantRole.EDITOR);
		await f.grant(m, { projectId: w.projectB.id }, undefined, GrantRole.VIEWER);
		await signInApi(m.user, w.org.id);
		expect(ids(await controller.getProjects(hapiRequest()))).toEqual([w.projectA.id]);
	});

	it("lists projects of all the user's orgs, not just the active one", async () => {
		const m = await f.createMember(w.other, ADMIN, w.owner.user);
		await signInApi(m.user, w.org.id);
		expect(ids(await controller.getProjects(hapiRequest()))).toEqual(
			ids([w.projectA, w.projectB, w.otherProject]),
		);
	});

	it("never shows projects of orgs the user is not in", async () => {
		await signInApi(w.otherOwner.user, w.other.id);
		expect(ids(await controller.getProjects(hapiRequest()))).toEqual([w.otherProject.id]);
	});

	it("is empty for a user without memberships", async () => {
		const loner = await f.createUser();
		await signInApi(loner);
		expect(await controller.getProjects(hapiRequest())).toEqual([]);
	});
});

describe("getProject", () => {
	it("owner gets the project with all its timelines", async () => {
		await signInApi(w.owner.user, w.org.id);
		const project = await controller.getProject(w.projectA.id);
		expect(project).toMatchObject({ id: w.projectA.id, name: w.projectA.name, nleProjectId: null });
		expect(ids(project.timelines)).toEqual(ids([w.tl1, w.tl2]));
	});

	it("a timeline grant shows only the granted timeline", async () => {
		await signInAs(w, MEMBER, { timelineId: w.tl1.id });
		const project = await controller.getProject(w.projectA.id);
		expect(ids(project.timelines)).toEqual([w.tl1.id]);
	});

	it("leaves out timelines where the member only reviews or watches", async () => {
		const m = await f.createMember(w.org, REVIEWER);
		await f.grant(m, { timelineId: w.tl1.id }, undefined, GrantRole.EDITOR);
		await f.grant(m, { timelineId: w.tl2.id }, undefined, GrantRole.VIEWER);
		await signInApi(m.user, w.org.id);
		const project = await controller.getProject(w.projectA.id);
		expect(ids(project.timelines)).toEqual([w.tl1.id]);
	});

	it("a project grant also covers timelines created later", async () => {
		await signInAs(w, MEMBER, { projectId: w.projectA.id });
		const later = await f.createTimeline(w.projectA);
		const project = await controller.getProject(w.projectA.id);
		expect(ids(project.timelines)).toEqual(ids([w.tl1, w.tl2, later]));
	});

	it.each([MEMBER, REVIEWER])("%s without a grant gets 404", async (role) => {
		await signInAs(w, role, { projectId: w.projectB.id });
		await expectHttpError(controller.getProject(w.projectA.id), 404);
	});

	it("404 for a project of another org, even for an owner", async () => {
		await signInApi(w.owner.user, w.org.id);
		await expectHttpError(controller.getProject(w.otherProject.id), 404);
	});

	it("404 for a project that doesn't exist", async () => {
		await signInApi(w.owner.user, w.org.id);
		await expectHttpError(controller.getProject("nope"), 404);
	});

	it("401 when not signed in", async () => {
		signOut();
		await expectHttpError(controller.getProject(w.projectA.id), 401);
	});
});

describe("createProject", () => {
	it("a reviewer learns that the role is the reason, not a bare 403", async () => {
		await signInAs(w, REVIEWER);
		await expectPluginRoleError(
			controller.createProject(hapiRequest(), { name: "New", organizationId: w.org.id }),
		);
		expect(await prisma.project.count({ where: { organizationId: w.org.id } })).toBe(2);
	});

	it("404 for an organization the user isn't in, also for a reviewer elsewhere", async () => {
		await signInAs(w, REVIEWER);
		await expectHttpError(
			controller.createProject(hapiRequest(), { name: "New", organizationId: w.other.id }),
			404,
		);
	});
});
