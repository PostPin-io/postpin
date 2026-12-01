import * as v from "valibot";
import { getPresignedUrl } from "@postpin-io/shared/storage";
import { shotThumbnails } from "@postpin-io/shared/types/ShotThumbnails";
import { prisma } from "../lib/database.ts";
import { env } from "../lib/env.ts";
import { ffmpeg } from "../lib/ffmpeg.ts";
import { s3Client } from "../lib/storage.ts";
import { blurhashFilter, blurhashOf, blurhashOutput, readAll } from "../lib/blurhash.ts";
import type { DataMigration } from "./index.ts";

/** The images are small, so a few ffmpeg at once stay cheap */
const CONCURRENCY = 4;

/** Blurhash of an image that is already in the bucket: no need to decode the video again */
export async function blurhashOfImage(url: string) {
	const run = ffmpeg([
		"-nostdin",
		"-v",
		"error",
		"-i",
		url,
		"-vf",
		blurhashFilter,
		...blurhashOutput("pipe:1"),
	]);
	const [rgba] = await Promise.all([readAll(run.stdout), run.done]);
	return blurhashOf(rgba);
}

/** Runs `fn` for every item, at most `limit` at once */
async function eachLimit<T>(items: T[], limit: number, fn: (item: T) => Promise<void>) {
	let next = 0;
	await Promise.all(
		Array.from({ length: Math.min(limit, items.length) }, async () => {
			while (next < items.length) await fn(items[next++]!);
		}),
	);
}

/**
 * Blurhashes for the thumbnails and shot thumbnails made before there were any. Computed from
 * the images in the bucket. One that fails (a missing file) is logged and keeps loading without.
 */
export const thumbnailBlurhash: DataMigration = {
	name: "2026-11-30-thumbnail-blurhash",
	async run({ progress }) {
		const thumbnails = await prisma.thumbnail.findMany({
			where: { blurhash: null, status: "COMPLETED" },
			select: { mediaId: true },
		});
		// Shot renders that finished without them; one that still runs is new and brings its own
		const shotMedia = await prisma.$queryRaw<{ id: string; shotThumbnails: unknown }[]>`
			SELECT id, "shotThumbnails" FROM media
			WHERE "shotThumbnails" IS NOT NULL
				AND "shotThumbnails"->'blurhashes' IS NULL
				AND "shotThumbnails"->'ready' IS NULL`;
		console.log(
			`Blurhashes for ${thumbnails.length} thumbnails and the shots of ${shotMedia.length} media`,
		);

		const total = thumbnails.length + shotMedia.length;
		let done = 0;
		let failed = 0;
		const step = () => progress(total ? ++done / total : 1);

		await eachLimit(thumbnails, CONCURRENCY, async ({ mediaId }) => {
			try {
				const url = await getPresignedUrl(s3Client, env, { mediaId, type: "thumbnail" });
				const blurhash = await blurhashOfImage(url);
				if (blurhash) {
					// a thumbnail rendered meanwhile has its own
					await prisma.thumbnail.updateMany({
						where: { mediaId, blurhash: null },
						data: { blurhash },
					});
				}
			} catch (error) {
				failed++;
				console.error(`Blurhash of the thumbnail of ${mediaId} failed`, error);
			}
			await step();
		});

		for (const media of shotMedia) {
			try {
				await backfillShots(media.id, media.shotThumbnails);
			} catch (error) {
				failed++;
				console.error(`Blurhashes of the shot thumbnails of ${media.id} failed`, error);
			}
			await step();
		}
		if (failed > 0) console.warn(`Blurhashes: ${failed} of ${total} left without`);
	},
};

async function backfillShots(mediaId: string, published: unknown) {
	const { count, generation } = v.parse(shotThumbnails, published);
	const blurhashes: (string | null)[] = Array.from({ length: count }, () => null);
	await eachLimit([...blurhashes.keys()], CONCURRENCY, async (index) => {
		const url = await getPresignedUrl(s3Client, env, {
			mediaId,
			type: "shotThumbnails",
			generation,
			index,
		});
		blurhashes[index] = await blurhashOfImage(url).catch((error: unknown) => {
			console.error(`Blurhash of shot ${index} of ${mediaId} failed`, error);
			return null;
		});
	});
	// Only onto the render they were computed from: a newer one may have been published meanwhile
	await prisma.$executeRaw`
		UPDATE media
		SET "shotThumbnails" = jsonb_set("shotThumbnails", '{blurhashes}', ${JSON.stringify(blurhashes)}::jsonb)
		WHERE id = ${mediaId}
			AND "shotThumbnails"->>'generation' IS NOT DISTINCT FROM ${generation ?? null}
			AND "shotThumbnails"->'blurhashes' IS NULL`;
}
