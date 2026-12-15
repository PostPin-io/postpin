import { describe, expect, it } from "vitest";
import { OrgRole } from "@postpin-io/shared/db/enums";
import {
	DEFAULT_MEMBER_SORT,
	matchesMember,
	nextSort,
	sortMembers,
} from "../../../src/routes/(root)/organizations/[organization]/settings/members/member-sort.ts";

const m = (name: string, email: string, role: OrgRole, canCreateProjects = false) => ({
	role,
	canCreateProjects,
	user: { name, email },
});

const members = [
	m("hannes", "h@x.de", OrgRole.MEMBER, true),
	m("Anna", "z@x.de", OrgRole.MEMBER),
	m("Rita", "r@x.de", OrgRole.OWNER),
	m("Theo", "a@x.de", OrgRole.ADMIN),
	m("Bert", "b@x.de", OrgRole.MEMBER, true),
];
const names = (list: typeof members) => list.map((x) => x.user.name);

describe("sortMembers", () => {
	it("by default: the highest role first, by name within a role", () => {
		expect(names(sortMembers(members, DEFAULT_MEMBER_SORT))).toEqual([
			"Rita",
			"Theo",
			"Anna",
			"Bert",
			"hannes",
		]);
	});

	it("names A to Z, ignoring case, and back", () => {
		const asc = sortMembers(members, { key: "name", direction: "asc" });
		expect(names(asc)).toEqual(["Anna", "Bert", "hannes", "Rita", "Theo"]);
		expect(names(sortMembers(members, { key: "name", direction: "desc" }))).toEqual(
			names(asc).reverse(),
		);
	});

	it("by e-mail", () => {
		expect(names(sortMembers(members, { key: "email", direction: "asc" }))).toEqual([
			"Theo",
			"Bert",
			"hannes",
			"Rita",
			"Anna",
		]);
	});

	it("who may create projects first: owners and admins always, then members with the switch", () => {
		expect(names(sortMembers(members, { key: "createProjects", direction: "asc" }))).toEqual([
			"Rita",
			"Theo",
			"Bert",
			"hannes",
			"Anna",
		]);
		// Turned around, ties still go by name
		expect(names(sortMembers(members, { key: "createProjects", direction: "desc" }))).toEqual([
			"Anna",
			"Bert",
			"hannes",
			"Rita",
			"Theo",
		]);
	});

	it("leaves the list it was given alone", () => {
		const before = names(members);
		sortMembers(members, { key: "name", direction: "asc" });
		expect(names(members)).toEqual(before);
	});
});

describe("nextSort", () => {
	it("a new column sorts ascending, the same one again turns it around", () => {
		const byName = nextSort(DEFAULT_MEMBER_SORT, "name");
		expect(byName).toEqual({ key: "name", direction: "asc" });
		expect(nextSort(byName, "name")).toEqual({ key: "name", direction: "desc" });
		expect(nextSort({ key: "name", direction: "desc" }, "name")).toEqual({
			key: "name",
			direction: "asc",
		});
	});
});

describe("matchesMember", () => {
	const anna = m("Anna Admin", "admin@test.local", OrgRole.ADMIN);

	it("matches everything without a query", () => {
		expect(matchesMember(anna, "")).toBe(true);
		expect(matchesMember(anna, "  ")).toBe(true);
	});

	it("finds by name or e-mail, ignoring case", () => {
		expect(matchesMember(anna, "anna")).toBe(true);
		expect(matchesMember(anna, "TEST.local")).toBe(true);
		expect(matchesMember(anna, "rita")).toBe(false);
	});

	it("needs every word, anywhere", () => {
		expect(matchesMember(anna, "admin anna")).toBe(true);
		expect(matchesMember(anna, "anna rita")).toBe(false);
	});
});
