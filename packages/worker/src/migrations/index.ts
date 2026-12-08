import { sharperSeekSprites } from "./sharper-seek-sprites.ts";
import { thumbnailBlurhash } from "./thumbnail-blurhash.ts";

/**
 * A change to the data that needs code, not only SQL (those are Prisma migrations). The worker
 * runs the unfinished ones when it starts, see handlers/dataMigrations.ts.
 *
 * `run` must be safe to run again: a failed or interrupted run starts over on the next start.
 * Items it can't migrate (a missing file) are better logged and skipped than failing the run,
 * which would block the migrations after it.
 */
export interface DataMigration {
	/** Stored once it finished: never rename one that shipped. Sorts by date, like the list */
	name: string;
	run(context: { progress(fraction: number): Promise<void> }): Promise<void>;
}

/** In the order they run. Append only */
export const dataMigrations: DataMigration[] = [thumbnailBlurhash, sharperSeekSprites];
