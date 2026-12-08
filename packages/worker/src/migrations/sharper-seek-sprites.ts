import { getQueue, Queues } from "@postpin-io/shared/queue";
import { prisma } from "../lib/database.ts";
import { env } from "../lib/env.ts";
import { TILE_WIDTH } from "../handlers/seekSprites.ts";
import type { DataMigration } from "./index.ts";

/**
 * Seek sprites from before the tiles had twice the size: queued to render again. Only queues
 * them; until a job is done the old sprites keep working, and one that fails leaves them.
 */
export const sharperSeekSprites: DataMigration = {
	name: "2026-12-08-sharper-seek-sprites",
	async run({ progress }) {
		const outdated = await prisma.$queryRaw<{ id: string }[]>`
			SELECT id FROM media
			WHERE "seekSprites" IS NOT NULL
				AND GREATEST(("seekSprites"->>'tileWidth')::numeric, ("seekSprites"->>'tileHeight')::numeric) < ${TILE_WIDTH}`;
		console.log(`Rendering the seek sprites of ${outdated.length} media again`);
		if (outdated.length > 0) {
			const queue = getQueue(Queues.light, env);
			await queue.addBulk(
				outdated.map(({ id }) => ({
					name: "seekSprites" as const,
					data: { mediaId: id },
					// a run again after an interruption finds the jobs under the same ids and adds nothing
					opts: { jobId: `sharper-sprites-${id}`, removeOnComplete: 100, removeOnFail: 100 },
				})),
			);
		}
		await progress(1);
	},
};
