import type { Queues } from "@postpin-io/shared/queue";
import type { TypedJob } from "../lib/worker.ts";
import { prisma } from "../lib/database.ts";
import { dataMigrations as all, type DataMigration } from "../migrations/index.ts";

/**
 * Runs the data migrations that haven't finished, in order. A failure stops the run: the ones
 * after it may build on it. Its error is stored, and the next start of the worker tries again.
 */
export async function dataMigrations(
	job: TypedJob<typeof Queues.maintenance, "dataMigrations">,
	migrations: DataMigration[] = all,
) {
	const finished = new Set(
		(
			await prisma.dataMigration.findMany({
				where: { finishedAt: { not: null } },
				select: { name: true },
			})
		).map((m) => m.name),
	);
	const pending = migrations.filter((m) => !finished.has(m.name));
	for (const [i, migration] of pending.entries()) {
		const { name } = migration;
		console.log(`Data migration ${name}: started`);
		await prisma.dataMigration.upsert({
			where: { name },
			create: { name },
			update: { startedAt: new Date(), error: null },
		});
		try {
			await migration.run({
				progress: (fraction) => job.updateProgress((i + fraction) / pending.length),
			});
		} catch (error) {
			console.error(`Data migration ${name}: failed`, error);
			await prisma.dataMigration.update({
				where: { name },
				data: { error: error instanceof Error ? (error.stack ?? error.message) : String(error) },
			});
			throw error;
		}
		await prisma.dataMigration.update({ where: { name }, data: { finishedAt: new Date() } });
		console.log(`Data migration ${name}: done`);
	}
	return { ran: pending.map((m) => m.name) };
}
