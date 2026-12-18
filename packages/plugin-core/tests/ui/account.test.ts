import { describe, expect, it } from "vitest";
import { sessionAccount } from "../../src/ui/account";

describe("sessionAccount", () => {
	it("keeps only the account fields for display", () => {
		expect(
			sessionAccount({
				user: { id: "1", name: " Ada Lovelace ", email: "ada@example.com", image: "unused" },
				session: { token: "unused" },
			}),
		).toEqual({ id: "1", name: "Ada Lovelace", email: "ada@example.com" });
	});
	it("can show an email on its own and preserves login without profile fields", () => {
		expect(sessionAccount({ user: { name: null, email: "a@example.com" } })).toEqual({
			id: "",
			name: "",
			email: "a@example.com",
		});
		expect(sessionAccount({})).toEqual({ id: "", name: "", email: "" });
		expect(sessionAccount(null)).toBeNull();
	});
});
