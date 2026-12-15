import { mayUsePluginsIn } from "#lib/roles.ts";
import { prisma } from "./database.ts";

/**
 * The user's memberships in which they may use the plugins (roles.ts, `mayUsePluginsIn`): owners
 * and admins, who may start projects, and who edits or manages something there
 */
export async function pluginMemberships(userId: string) {
	const memberships = await prisma.member.findMany({
		where: { userId },
		// a grant on a single export gives no plugin right (mayUsePluginsIn)
		include: { memberGrants: { where: { exportId: null }, select: { role: true } } },
	});
	return memberships.filter((m) =>
		mayUsePluginsIn(
			m,
			m.memberGrants.map((g) => g.role),
		),
	);
}

/**
 * Whether the user may sign a plugin in (approve a device code): the plugin right in at least one
 * organization, or no organization yet (the first one they create makes them its owner)
 */
export async function userMayUsePlugins(userId: string) {
	const [count, allowed] = await Promise.all([
		prisma.member.count({ where: { userId } }),
		pluginMemberships(userId),
	]);
	return count === 0 || allowed.length > 0;
}
