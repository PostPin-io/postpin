import { describe, expect, it } from "vitest";
import { Role } from "@postpin-io/shared/db/enums";
import { accessAt, byAccessGroup, itemCount, type AccessPlace } from "#lib/access.ts";

const P = "project";
const grant = (id: string, at: { projectId?: string; timelineId?: string; exportId?: string }) => ({
	id,
	projectId: at.projectId ?? null,
	timelineId: at.timelineId ?? null,
	exportId: at.exportId ?? null,
	timeline: at.timelineId ? { projectId: P } : null,
	export: at.exportId
		? { timelineId: at.exportId.startsWith("a") ? "tlA" : "tlB", timeline: { projectId: P } }
		: null,
});
const project: AccessPlace = { type: "project", projectId: P };
const tlA: AccessPlace = { type: "timeline", projectId: P, timelineId: "tlA" };
const expA: AccessPlace = { type: "export", projectId: P, timelineId: "tlA", exportId: "a1" };

describe("accessAt", () => {
	it("owners and admins everywhere", () => {
		expect(accessAt(expA, Role.ADMIN, [])).toEqual({ kind: "orgWide" });
	});

	it("inherited access carries the grant it comes from", () => {
		const g = grant("g", { projectId: P });
		expect(accessAt(project, Role.MEMBER, [g])).toEqual({ kind: "direct", grant: g });
		expect(accessAt(tlA, Role.MEMBER, [g])).toEqual({ kind: "viaProject", grant: g });
		const t = grant("t", { timelineId: "tlA" });
		expect(accessAt(expA, Role.MEMBER, [t])).toEqual({ kind: "viaTimeline", grant: t });
	});

	it("items in separate branches: partial, each with its grant", () => {
		const t = grant("t", { timelineId: "tlB" });
		const e = grant("e", { exportId: "a1" });
		expect(accessAt(project, Role.REVIEWER, [t, e])).toEqual({ kind: "partial", grants: [t, e] });
		expect(accessAt(tlA, Role.REVIEWER, [t, e])).toEqual({ kind: "partial", grants: [e] });
		expect(accessAt({ ...tlA, timelineId: "tlC" }, Role.REVIEWER, [t, e])).toBeNull();
	});
});

describe("byAccessGroup", () => {
	it("whole access by role, then partial, then invitations", () => {
		const person = (name: string, role: Role, kind: string, pending = false) => ({
			name,
			role,
			pending: pending ? {} : null,
			access: { kind: kind as "direct" },
		});
		const list = [
			person("inv-partial", Role.REVIEWER, "partial", true),
			person("Zed", Role.REVIEWER, "partial"),
			person("inv", Role.REVIEWER, "direct", true),
			person("Lea", Role.MEMBER, "direct"),
			person("Owner", Role.OWNER, "orgWide"),
		];
		expect(list.sort(byAccessGroup).map((p) => p.name)).toEqual([
			"Owner",
			"Lea",
			"Zed",
			"inv",
			"inv-partial",
		]);
	});

	it("counts items", () => {
		expect([1, 3].map(itemCount)).toEqual(["1 item", "3 items"]);
	});
});
