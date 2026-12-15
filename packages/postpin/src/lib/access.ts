// The access list of a project, timeline or export: who can open it and how. Shared by
// getTargetAccess (grants.remote.ts), the faces on the cards (access-preview.ts) and the dialog.
// docs/plans/access-list.md
import type { OrgRole } from "@postpin-io/shared/db/enums";
import { isOrgWide, ORG_ROLES } from "#lib/roles.ts";

/** A grant of a member or an invitation inside the project in question */
export type GrantRow = {
	id: string;
	projectId: string | null;
	timelineId: string | null;
	exportId: string | null;
	timeline: { projectId: string } | null;
	export: { timelineId: string; timeline: { projectId: string } } | null;
};

/**
 * How someone gets to a project, timeline or export:
 * - orgWide: owner or admin, sees everything
 * - direct: a grant on exactly this place, the one that can be removed here
 * - viaProject: on a timeline or export, through a grant on its whole project
 * - viaTimeline: on an export, through a grant on its whole timeline
 * - partial: no access to the place itself, only to some timelines or exports inside it (their
 *   grants: each of them a place shared on its own). Also when those are all of them today: what is
 *   added later stays closed to them.
 *
 * `grant` is the grant it comes from, also when it lies further up: its id is the key of its role.
 */
export type Access<G extends GrantRow = GrantRow> =
	| { kind: "orgWide" }
	| { kind: "direct"; grant: G }
	| { kind: "viaProject"; grant: G }
	| { kind: "viaTimeline"; grant: G }
	| { kind: "partial"; grants: G[] };

export type AccessPlace =
	| { type: "project"; projectId: string }
	| { type: "timeline"; projectId: string; timelineId: string }
	| { type: "export"; projectId: string; timelineId: string; exportId: string };

/** null: they can't open the place, nor anything in it */
export function accessAt<G extends GrantRow>(
	place: AccessPlace,
	role: OrgRole,
	grants: G[],
): Access<G> | null {
	if (isOrgWide(role)) return { kind: "orgWide" };

	const projectGrant = grants.find((g) => g.projectId === place.projectId);
	if (place.type === "export") {
		const own = grants.find((g) => g.exportId === place.exportId);
		if (own) return { kind: "direct", grant: own };
		const timelineGrant = grants.find((g) => g.timelineId === place.timelineId);
		if (timelineGrant) return { kind: "viaTimeline", grant: timelineGrant };
		return projectGrant ? { kind: "viaProject", grant: projectGrant } : null;
	}
	if (place.type === "timeline") {
		const own = grants.find((g) => g.timelineId === place.timelineId);
		if (own) return { kind: "direct", grant: own };
		if (projectGrant) return { kind: "viaProject", grant: projectGrant };
		const inside = grants.filter((g) => g.export?.timelineId === place.timelineId);
		return inside.length ? { kind: "partial", grants: inside } : null;
	}
	if (projectGrant) return { kind: "direct", grant: projectGrant };
	const inside = grants.filter(
		(g) =>
			g.timeline?.projectId === place.projectId || g.export?.timeline.projectId === place.projectId,
	);
	return inside.length ? { kind: "partial", grants: inside } : null;
}

/** Access to the whole place, not only to some of what's inside */
export const isWhole = (access: Access | { kind: Access["kind"] }) => access.kind !== "partial";

/**
 * The button on a card that opens its access list (AccessStack.svelte, access-preview.ts): the
 * first few members with access to the whole thing (those given this one before owners and admins)
 * and how many there are in all. Who sees only some items inside, and invitations, show only in
 * the list.
 */
export type AccessPreview = {
	/** Members with access to the whole thing: the faces and "+N" */
	count: number;
	people: {
		key: string;
		name: string;
		image: string | null;
		hue: number | null;
	}[];
};

const rank = (role: OrgRole) => ORG_ROLES.indexOf(role);

/** Owners first, then admins, then members; by name within a role */
export const byRoleThenName = (
	a: { role: OrgRole; name: string },
	b: { role: OrgRole; name: string },
) => rank(a.role) - rank(b.role) || a.name.localeCompare(b.name);

/**
 * The order of the access list: access to the whole thing first (owners, admins, then by role and
 * name), then who sees only some items inside, then invitations (whole before partial).
 */
export function accessGroup(p: { pending: unknown; access: { kind: Access["kind"] } }) {
	return (p.pending ? 2 : 0) + (isWhole(p.access) ? 0 : 1);
}

export const byAccessGroup = <
	T extends { pending: unknown; access: { kind: Access["kind"] }; role: OrgRole; name: string },
>(
	a: T,
	b: T,
) =>
	accessGroup(a) - accessGroup(b) ||
	(accessGroup(a) === 0 ? byRoleThenName(a, b) : a.name.localeCompare(b.name));

/** "1 item", "3 items": how many places inside are shared with someone on their own */
export const itemCount = (n: number) => `${n} item${n === 1 ? "" : "s"}`;
