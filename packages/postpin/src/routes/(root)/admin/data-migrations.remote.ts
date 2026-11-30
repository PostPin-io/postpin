import { query } from "$app/server";
import { prisma } from "#lib/server/database.ts";
import { requireSystemAdmin } from "#lib/server/system-admin.ts";

/**
 * The data migrations the worker ran or is running (packages/worker/src/migrations), newest first.
 * Ones that never started aren't listed: only the worker knows them.
 */
export const getDataMigrations = query(async () => {
	requireSystemAdmin();
	const rows = await prisma.dataMigration.findMany({ orderBy: { startedAt: "desc" } });
	return rows.map((row) => ({
		...row,
		state: row.finishedAt
			? ("done" as const)
			: row.error
				? ("failed" as const)
				: ("running" as const),
	}));
});
