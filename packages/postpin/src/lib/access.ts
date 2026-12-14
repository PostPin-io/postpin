// The access list of a project, timeline or export: who can open it and how. Shared by
// getTargetAccess (grants.remote.ts) and the dialog. docs/plans/access-list.md
import type { Role } from "@postpin-io/shared/db/enums";
import { isOrgWide, ORG_ROLES } from "#lib/roles.ts";

/**
 * How a member gets to a project, timeline or export:
 * - orgWide: owner or admin, sees everything
 * - direct: a grant on exactly this place, the one that can be removed here
 * - viaProject: on a timeline or export, through a grant on its whole project
 * - viaTimeline: on an export, through a grant on its whole timeline
 * - partial: on a project, only some of its timelines or exports; on a timeline, only some of its
 *   exports (their names)
 */
export type Access =
	| { kind: "orgWide" }
	| { kind: "direct"; grantId: string }
	| { kind: "viaProject" }
	| { kind: "viaTimeline" }
	| { kind: "partial"; timelines: string[]; exports: string[] };

/** A member's grant inside the project in question */
export type GrantRow = {
	id: string;
	projectId: string | null;
	timelineId: string | null;
	exportId: string | null;
	timeline: { projectId: string; name: string } | null;
	export: { timelineId: string; name: string; timeline: { projectId: string } } | null;
};

export type AccessPlace =
	| { type: "project"; projectId: string }
	| { type: "timeline"; projectId: string; timelineId: string }
	| { type: "export"; projectId: string; timelineId: string; exportId: string };

/** null: the member can't open the place */
export function accessAt(place: AccessPlace, role: Role, grants: GrantRow[]): Access | null {
	if (isOrgWide(role)) return { kind: "orgWide" };

	const projectGrant = grants.find((g) => g.projectId === place.projectId);
	if (place.type === "export") {
		const own = grants.find((g) => g.exportId === place.exportId);
		if (own) return { kind: "direct", grantId: own.id };
		if (grants.some((g) => g.timelineId === place.timelineId)) return { kind: "viaTimeline" };
		return projectGrant ? { kind: "viaProject" } : null;
	}
	if (place.type === "timeline") {
		const own = grants.find((g) => g.timelineId === place.timelineId);
		if (own) return { kind: "direct", grantId: own.id };
		if (projectGrant) return { kind: "viaProject" };
		const exports = grants.filter((g) => g.export?.timelineId === place.timelineId);
		return exports.length
			? { kind: "partial", timelines: [], exports: exports.map((g) => g.export!.name) }
			: null;
	}
	if (projectGrant) return { kind: "direct", grantId: projectGrant.id };
	const timelines = grants.filter((g) => g.timeline?.projectId === place.projectId);
	const exports = grants.filter((g) => g.export?.timeline.projectId === place.projectId);
	return timelines.length || exports.length
		? {
				kind: "partial",
				timelines: timelines.map((g) => g.timeline!.name),
				exports: exports.map((g) => g.export!.name),
			}
		: null;
}

/**
 * The button on a card that opens its access list: the first few people with access (those given
 * this one before owners and admins) and how many there are in all. access-preview.ts
 */
export type AccessPreview = {
	count: number;
	people: {
		key: string;
		name: string;
		image: string | null;
		/** null: invited, no account yet */
		hue: number | null;
		pending: boolean;
	}[];
};

const rank = (role: Role) => ORG_ROLES.indexOf(role);

/** Owners first, then admins, members and reviewers; by name within a role */
export const byRoleThenName = (a: { role: Role; name: string }, b: { role: Role; name: string }) =>
	rank(a.role) - rank(b.role) || a.name.localeCompare(b.name);

const count = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;

/**
 * What a partial access covers, for the line under someone's name. On a timeline: "1 of 3 exports"
 * (`of`: its exports). On a project: "2 of 5 timelines" (`of`: its timelines), "1 export", or
 * "1 timeline, 2 exports".
 */
export function partialLabel(
	place: "project" | "timeline",
	access: { timelines: string[]; exports: string[] },
	of: number,
) {
	const t = access.timelines.length;
	const e = access.exports.length;
	if (place === "timeline") return `${e} of ${count(of, "export")}`;
	if (t && e) return `${count(t, "timeline")}, ${count(e, "export")}`;
	return t ? `${t} of ${count(of, "timeline")}` : count(e, "export");
}
