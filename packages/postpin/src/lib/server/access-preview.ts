// The faces on the access button of a project, timeline or export card (AccessStack.svelte): the
// first few members who can open the whole thing and how many there are in all. Same people as in
// the access list itself
// (getTargetAccess), loaded once for a whole page of cards. docs/plans/access-list.md
import {
	accessAt,
	byRoleThenName,
	isWhole,
	type AccessPlace,
	type AccessPreview,
} from "#lib/access.ts";
import { prisma } from "#lib/server/database.ts";
import { userHue } from "#lib/user-color.ts";

/** How many faces the button shows before "+N" */
export const PREVIEW_FACES = 3;

const grantRow = {
	id: true,
	projectId: true,
	timelineId: true,
	exportId: true,
	timeline: { select: { projectId: true } },
	export: { select: { timelineId: true, timeline: { select: { projectId: true } } } },
} as const;

/**
 * Loads every member of the organization with their grants in these projects, once; the function
 * it returns gives the preview of any place in them.
 */
export async function accessPreviews(organizationId: string, projectIds: string[]) {
	const inProjects = {
		OR: [
			{ projectId: { in: projectIds } },
			{ timeline: { projectId: { in: projectIds } } },
			{ export: { timeline: { projectId: { in: projectIds } } } },
		],
	};
	const members = await prisma.member.findMany({
		where: { organizationId },
		select: {
			id: true,
			role: true,
			userId: true,
			user: { select: { name: true, image: true } },
			memberGrants: { where: inProjects, select: grantRow },
		},
	});
	const people = members.map((m) => ({
		key: `member:${m.id}`,
		name: m.user.name,
		image: m.user.image,
		hue: userHue(m.userId),
		role: m.role,
		grants: m.memberGrants,
	}));

	return (place: AccessPlace): AccessPreview => {
		// Faces: members who can open the whole thing. Who was given this one comes first: owners
		// and admins would be the same on every card. Then by role and name, as in the list
		const whole = people
			.map((p) => ({ ...p, access: accessAt(place, p.role, p.grants) }))
			.filter((p) => p.access !== null && isWhole(p.access))
			.sort(
				(a, b) =>
					Number(a.access!.kind === "orgWide") - Number(b.access!.kind === "orgWide") ||
					byRoleThenName(a, b),
			);
		return {
			count: whole.length,
			people: whole
				.slice(0, PREVIEW_FACES)
				.map(({ key, name, image, hue }) => ({ key, name, image, hue })),
		};
	};
}
