// The faces on the access button of a project, timeline or export card (AccessStack.svelte): the
// first few people who can open it and how many there are in all. Same people as in the access
// list itself (getTargetAccess), loaded once for a whole page of cards. docs/plans/access-list.md
import { accessAt, byRoleThenName, type AccessPlace, type AccessPreview } from "#lib/access.ts";
import { prisma } from "#lib/server/database.ts";
import { userHue } from "#lib/user-color.ts";

/** How many faces the button shows before "+N" */
export const PREVIEW_FACES = 3;

const grantRow = {
	id: true,
	projectId: true,
	timelineId: true,
	exportId: true,
	timeline: { select: { projectId: true, name: true } },
	export: { select: { timelineId: true, name: true, timeline: { select: { projectId: true } } } },
} as const;

/**
 * Loads everyone in the organization with their grants in these projects, once; the function it
 * returns gives the preview of any place in them.
 */
export async function accessPreviews(organizationId: string, projectIds: string[]) {
	const inProjects = {
		OR: [
			{ projectId: { in: projectIds } },
			{ timeline: { projectId: { in: projectIds } } },
			{ export: { timeline: { projectId: { in: projectIds } } } },
		],
	};
	const [members, invitations] = await Promise.all([
		prisma.member.findMany({
			where: { organizationId },
			select: {
				id: true,
				role: true,
				userId: true,
				user: { select: { name: true, email: true, image: true } },
				memberGrants: { where: inProjects, select: grantRow },
			},
		}),
		prisma.invitation.findMany({
			where: { organizationId, status: "pending" },
			select: {
				id: true,
				email: true,
				role: true,
				grants: { where: inProjects, select: grantRow },
			},
		}),
	]);

	// Joined another way in the meantime: they're listed as members (as in getTargetAccess)
	const memberEmails = new Set(members.map((m) => m.user.email.toLowerCase()));
	const people = [
		...members.map((m) => ({
			key: `member:${m.id}`,
			name: m.user.name,
			image: m.user.image,
			hue: userHue(m.userId) as number | null,
			pending: false,
			role: m.role,
			grants: m.memberGrants,
		})),
		...invitations
			.filter((i) => !memberEmails.has(i.email.toLowerCase()))
			.map((i) => ({
				key: `invitation:${i.id}`,
				name: i.email,
				image: null,
				hue: null,
				pending: true,
				role: i.role,
				grants: i.grants,
			})),
	];

	return (place: AccessPlace): AccessPreview => {
		const withAccess = people
			.map((p) => ({ ...p, access: accessAt(place, p.role, p.grants) }))
			.filter((p) => p.access !== null)
			// Who was given this one comes first: owners and admins would be the same on every card.
			// Then as in the list: members by role and name, invitations after them
			.sort(
				(a, b) =>
					Number(a.access!.kind === "orgWide") - Number(b.access!.kind === "orgWide") ||
					Number(a.pending) - Number(b.pending) ||
					byRoleThenName(a, b),
			);
		return {
			count: withAccess.length,
			people: withAccess
				.slice(0, PREVIEW_FACES)
				.map(({ key, name, image, hue, pending }) => ({ key, name, image, hue, pending })),
		};
	};
}
