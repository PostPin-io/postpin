// The search field of the access list (AddPeople.svelte): what it filters, when it offers an
// invitation and what Enter does. docs/plans/access-list.md
import { matchesSearch } from "#lib/search.ts";

type Searchable = { name: string; email: string };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Whether someone matches what was typed, by name or e-mail. Nothing typed: everyone */
export const matchesPerson = (p: Searchable, search: string) =>
	!search.trim() || matchesSearch(p.name, search) || matchesSearch(p.email, search);

/**
 * The address to invite: a valid e-mail address that nobody in the organization has, members or
 * invited (those are added, never invited twice). null: nothing to invite.
 */
export function inviteAddress(search: string, knownEmails: string[], mayInvite: boolean) {
	const email = search.trim();
	if (!mayInvite || !EMAIL.test(email)) return null;
	const lower = email.toLowerCase();
	return knownEmails.some((e) => e.toLowerCase() === lower) ? null : email;
}

/**
 * What Enter does in the search field: invite the address typed, or add the one suggestion left.
 * Never when someone in "People" matches too: who sees some items in here already is widened only
 * in their own row, and a match there means Enter could be meant for them.
 */
export function enterAction<P extends Searchable>(input: {
	search: string;
	/** Who could be added, filtered by the search */
	suggestions: P[];
	/** How many people in the list above match the search */
	peopleMatches: number;
	invite: string | null;
}): { type: "invite"; email: string } | { type: "add"; person: P } | null {
	if (!input.search.trim() || input.peopleMatches > 0) return null;
	if (input.invite) return { type: "invite", email: input.invite };
	if (input.suggestions.length === 1) return { type: "add", person: input.suggestions[0]! };
	return null;
}
