import type { Queues } from "@postpin-io/shared/queue";
import { deleteShotThumbnails, getPresignedUrl, getS3ObjectPath } from "@postpin-io/shared/storage";
import { getShots } from "@postpin-io/shared/logic/shots";
import type { TimelineSnapshot } from "@postpin-io/shared/types/TimelineSnapshot";
import { secondsAtFrame } from "@postpin-io/shared/logic/timecode";
import type { ShotThumbnails } from "@postpin-io/shared/types/ShotThumbnails";
import { orientBox } from "@postpin-io/shared/media/hls";
import type { TypedJob } from "../lib/worker.ts";
import { prisma } from "../lib/database.ts";
import { displayedPicture } from "../lib/picture.ts";
import { s3Client } from "../lib/storage.ts";
import { env } from "../lib/env.ts";
import { storeImageSizes } from "../lib/image-sizes.ts";
import { BLURHASH_WIDTH } from "../lib/blurhash.ts";
import { delegate } from "../lib/delegation.ts";
import { reviewSource } from "../lib/review-source.ts";
import { runShotThumbnails, type ShotThumbnailsInput } from "../executor/shotThumbnails.ts";

const WIDTH = 320;
const HEIGHT = 180;
// For big tiles in the shot grid; the page only loads it when a tile is wider than the small one
const LARGE_WIDTH = 1280;
const LARGE_HEIGHT = 720;
/** How often the images that are ready so far are published, so the page can show them */
export const PROGRESS_INTERVAL_MS = 1000;

type ShotThumbnailsJob = TypedJob<typeof Queues.light, "shotThumbnails">;

/**
 * Two JPEGs per shot of the export's timeline snapshot, a small and a large one, letterboxed into
 * 16:9 boxes, or 9:16 ones for portrait video.
 *
 * Changing the cuts queues a new render while older ones may still run. Each render is a
 * generation with its own S3 keys, and only the media's current shotThumbnailsGeneration
 * publishes; a render that was overtaken deletes its images instead. The snapshot and the
 * generation are read together and changed together, so the shots always fit the generation.
 */
export function shotThumbnails(job: ShotThumbnailsJob, token?: string) {
	// Jobs queued before generations existed (an update while media were processing) have none.
	// They belong to media without one and use the keys without a generation, as before.
	const generation: string | null = job.data.generation ?? null;
	const { mediaId } = job.data;

	/**
	 * Conditional: a newer render may have been requested while this one ran. `ready` while it
	 * still runs. Resolves with whether this render is still the current one.
	 */
	const publish = async (
		input: ShotThumbnailsInput,
		blurhashes: (string | null)[],
		ready?: number,
	) => {
		const { count } = await prisma.media.updateMany({
			where: { id: mediaId, shotThumbnailsGeneration: generation },
			data: {
				shotThumbnails: {
					count: input.shots.length,
					width: input.small.width,
					height: input.small.height,
					large: input.large,
					// a copy: the renders still running keep filling in the array
					blurhashes: [...blurhashes],
					...(generation && { generation }),
					...(ready !== undefined && { ready }),
				} satisfies ShotThumbnails,
			},
		});
		return count > 0;
	};

	return delegate(job, token, {
		step: "shotThumbnails",
		async prepare() {
			const exprt = await prisma.export.findUniqueOrThrow({
				where: { mediaId },
				select: {
					timelineSnapshot: true,
					media: {
						select: {
							shotThumbnailsGeneration: true,
							original: { select: { width: true, height: true, rotation: true } },
						},
					},
				},
			});
			if ((exprt.media?.shotThumbnailsGeneration ?? null) !== generation) {
				console.log(`Shot thumbnails ${generation} of ${mediaId} were overtaken, skipped`);
				return { skip: undefined };
			}
			if (!exprt.timelineSnapshot) throw new Error("shotThumbnails needs a timeline snapshot");
			const snapshot = exprt.timelineSnapshot as unknown as TimelineSnapshot;
			// landscape boxes when even the original can't tell
			const picture = (await displayedPicture(exprt.media?.original, () =>
				getPresignedUrl(s3Client, env, { mediaId, type: "original" }),
			)) ?? { width: 16, height: 9 };
			const small = orientBox({ width: WIDTH, height: HEIGHT }, picture);
			const large = orientBox({ width: LARGE_WIDTH, height: LARGE_HEIGHT }, picture);
			const key = (index: number, large: boolean) =>
				getS3ObjectPath({
					mediaId,
					type: "shotThumbnails",
					generation: generation ?? undefined,
					index,
					large,
				});
			const shots = getShots(snapshot).map((shot) => ({
				index: shot.index,
				seconds: secondsAtFrame(shot.thumbnailFrame, snapshot),
				small: key(shot.index, false),
				large: key(shot.index, true),
			}));
			return {
				input: {
					source: await reviewSource(mediaId),
					shots,
					small,
					large,
					// the raw copy for the blurhash, in the box of the others
					tiny: {
						width: BLURHASH_WIDTH,
						height: Math.round((BLURHASH_WIDTH * small.height) / small.width),
					},
				},
				outputs: shots.flatMap((shot) => [shot.small, shot.large]),
			};
		},
		// Here the images that are ready are published while the others still render; the shots are
		// taken in order but finish in any order, so what the page can show is the unbroken run
		// from the first shot. A newer render taking over stops this one.
		async local(job, { input }, ctx) {
			const finished = new Set<number>();
			let ready = 0;
			let publishedReady = 0;
			let lastPublish = Date.now();
			return runShotThumbnails(input, ctx, {
				async onShotDone(index, blurhashes, done) {
					finished.add(index);
					while (finished.has(ready)) ready++;
					if (ready === publishedReady || ready === input.shots.length) return true;
					if (Date.now() - lastPublish < PROGRESS_INTERVAL_MS) return true;
					lastPublish = Date.now();
					publishedReady = ready;
					return publish(input, blurhashes, ready);
				},
			});
		},
		async apply(_job, { input }, output) {
			const blurhashes = Array.from({ length: input.shots.length }, (_, i) => {
				const hash = output.blurhashes[i];
				return typeof hash === "string" ? hash : null;
			});
			const stopped = "stopped" in output && output.stopped === true;
			const published = !stopped && (await publish(input, blurhashes));
			if (!published) {
				console.log(`Shot thumbnails ${generation} of ${mediaId} were overtaken, deleting them`);
				// leftovers only cost space; the job itself did nothing wrong
				await deleteShotThumbnails(s3Client, env, mediaId, (g) => g === generation).catch(
					(err: unknown) => console.error(`Deleting shot thumbnails of ${mediaId} failed`, err),
				);
				return;
			}
			// Only older generations: a newer render that is running keeps its images. Keys without a
			// generation are from before generations existed (nothing is older than those).
			if (generation !== null) {
				await deleteShotThumbnails(
					s3Client,
					env,
					mediaId,
					(g) => g === null || g < generation,
				).catch((err: unknown) =>
					console.error(`Deleting old shot thumbnails of ${mediaId} failed`, err),
				);
			}
			// After the cleanup, so the old images aren't counted. setMediaProcessingDone measures
			// after the first processing, but a render after changing the cuts runs on its own. A
			// failed measurement only leaves the storage stats behind; the thumbnails are fine.
			await storeImageSizes(mediaId).catch((err: unknown) =>
				console.error(`Measuring the images of ${mediaId} failed`, err),
			);
		},
	});
}
