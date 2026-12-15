// Sorting the members table by a column: a click on its heading sorts by it, a second click
// turns the order around. Ties go by name.
import type { OrgRole } from "@postpin-io/shared/db/enums";
import { isOrgWide, ORG_ROLES } from "#lib/roles.ts";

export type MemberSortKey = "name" | "email" | "role" | "createProjects";
export type SortDirection = "asc" | "desc";
export type MemberSort = { key: MemberSortKey; direction: SortDirection };

type SortableMember = {
	role: OrgRole;
	canCreateProjects: boolean;
	user: { name: string; email: string };
};

/** Owners first, as everywhere roles are listed */
export const DEFAULT_MEMBER_SORT: MemberSort = { key: "role", direction: "asc" };

const text = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base" });
/** Owners and admins may always, so they come before members with the switch on */
const createRank = (m: SortableMember) => (isOrgWide(m.role) ? 0 : m.canCreateProjects ? 1 : 2);

/**
 * "asc" is the natural order of each column: names and e-mails A to Z, the highest role first,
 * who may create projects first
 */
const COMPARE: Record<MemberSortKey, (a: SortableMember, b: SortableMember) => number> = {
	name: (a, b) => text(a.user.name, b.user.name),
	email: (a, b) => text(a.user.email, b.user.email),
	role: (a, b) => ORG_ROLES.indexOf(a.role) - ORG_ROLES.indexOf(b.role),
	createProjects: (a, b) => createRank(a) - createRank(b),
};

export function sortMembers<M extends SortableMember>(members: readonly M[], sort: MemberSort) {
	const sign = sort.direction === "asc" ? 1 : -1;
	return [...members].sort(
		(a, b) =>
			sign * COMPARE[sort.key](a, b) ||
			text(a.user.name, b.user.name) ||
			text(a.user.email, b.user.email),
	);
}

/** The sort after a click on a column heading: that column, or the other way round */
export const nextSort = (current: MemberSort, key: MemberSortKey): MemberSort =>
	current.key === key
		? { key, direction: current.direction === "asc" ? "desc" : "asc" }
		: { key, direction: "asc" };

/** The search above the table: every word must appear in the name or the e-mail address */
export function matchesMember(member: { user: { name: string; email: string } }, query: string) {
	const words = query.toLowerCase().split(/\s+/).filter(Boolean);
	const text = `${member.user.name} ${member.user.email}`.toLowerCase();
	return words.every((word) => text.includes(word));
}
