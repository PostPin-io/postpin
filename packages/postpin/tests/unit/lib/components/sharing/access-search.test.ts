import { describe, expect, it } from "vitest";
import {
	enterAction,
	inviteAddress,
	matchesPerson,
} from "#lib/components/sharing/access-search.ts";

const lea = { name: "Lea Berger", email: "lea@example.test" };
const tom = { name: "Tom Weber", email: "tom@example.test" };

describe("matchesPerson", () => {
	it("matches name or e-mail, everyone without a search", () => {
		expect(matchesPerson(lea, "berg")).toBe(true);
		expect(matchesPerson(lea, "LEA@EX")).toBe(true);
		expect(matchesPerson(lea, "tom")).toBe(false);
		expect(matchesPerson(lea, "  ")).toBe(true);
	});
});

describe("inviteAddress", () => {
	it("a new valid address, for who may invite", () => {
		expect(inviteAddress(" new@example.test ", [], true)).toBe("new@example.test");
		expect(inviteAddress("new@example.test", [], false)).toBeNull();
		expect(inviteAddress("new@example", [], true)).toBeNull();
	});

	it("never an address someone in the organization has, invited or member", () => {
		expect(inviteAddress("Lea@Example.test", [lea.email], true)).toBeNull();
	});
});

describe("enterAction", () => {
	const base = { suggestions: [] as (typeof lea)[], peopleMatches: 0, invite: null };

	it("adds the only suggestion left", () => {
		expect(enterAction({ ...base, search: "tom", suggestions: [tom] })).toEqual({
			type: "add",
			person: tom,
		});
	});

	it("does nothing without a search, or with several suggestions", () => {
		expect(enterAction({ ...base, search: "", suggestions: [tom] })).toBeNull();
		expect(enterAction({ ...base, search: "e", suggestions: [tom, lea] })).toBeNull();
	});

	it("never adds when someone in People matches: partial access is widened in its row only", () => {
		// Nina sees 3 items; typing her name finds her in People, and a namesake to add
		expect(
			enterAction({ ...base, search: "nina", suggestions: [tom], peopleMatches: 1 }),
		).toBeNull();
		expect(
			enterAction({
				...base,
				search: "nina@example.test",
				peopleMatches: 1,
				invite: "nina@example.test",
			}),
		).toBeNull();
	});

	it("invites a new address", () => {
		expect(enterAction({ ...base, search: "new@x.test", invite: "new@x.test" })).toEqual({
			type: "invite",
			email: "new@x.test",
		});
	});
});
