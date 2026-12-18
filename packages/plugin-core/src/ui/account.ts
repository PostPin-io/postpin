export interface Account {
	id: string;
	name: string;
	email: string;
}

// Both bridges return a Better Auth session. Only keep the fields the menu displays.
export function sessionAccount(session: unknown): Account | null {
	if (!session) return null;
	const user = typeof session === "object" && "user" in session ? session.user : null;
	const field = (key: string) => {
		const value = user && typeof user === "object" && Reflect.get(user, key);
		return typeof value === "string" ? value.trim() : "";
	};
	return { id: field("id"), name: field("name"), email: field("email") };
}
