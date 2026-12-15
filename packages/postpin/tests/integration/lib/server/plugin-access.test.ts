import { describe, expect, it } from "vitest";
import { GrantRole } from "@postpin-io/shared/db/enums";
import { Persona } from "../../../helpers/persona.ts";
import { userMayUsePlugins } from "#lib/server/plugin-access.ts";
import * as f from "../../../helpers/factories.ts";

const { OWNER, MEMBER, REVIEWER } = Persona;

describe("userMayUsePlugins (device sign-in of a plugin)", () => {
	it("refuses who only reviews or watches, in every organization", async () => {
		const m = await f.createMember(await f.createOrg(), REVIEWER);
		await f.createMember(await f.createOrg(), REVIEWER, m.user);
		expect(await userMayUsePlugins(m.userId)).toBe(false);
	});

	it("lets in a reviewer who is a member somewhere else", async () => {
		const m = await f.createMember(await f.createOrg(), REVIEWER);
		await f.createMember(await f.createOrg(), MEMBER, m.user);
		expect(await userMayUsePlugins(m.userId)).toBe(true);
	});

	it("lets in members and up", async () => {
		const m = await f.createMember(await f.createOrg(), OWNER);
		expect(await userMayUsePlugins(m.userId)).toBe(true);
	});

	it("lets in who edits or manages something, also without starting projects", async () => {
		const org = await f.createOrg();
		const m = await f.createMember(org, REVIEWER);
		const project = await f.createProject(org);
		await f.grant(m, { projectId: project.id }, undefined, GrantRole.VIEWER);
		expect(await userMayUsePlugins(m.userId)).toBe(false);
		await f.grant(
			m,
			{ timelineId: (await f.createTimeline(project)).id },
			undefined,
			GrantRole.EDITOR,
		);
		expect(await userMayUsePlugins(m.userId)).toBe(true);
	});

	it("lets in someone without an organization yet", async () => {
		const u = await f.createUser();
		expect(await userMayUsePlugins(u.id)).toBe(true);
	});
});
