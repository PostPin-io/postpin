import { getQueue, mediaJobRetries, Queues, type TypedQueue } from "@postpin-io/shared/queue";
import { displaySize } from "@postpin-io/shared/media/hls";
import { newShotThumbnailsGeneration } from "@postpin-io/shared/types/ShotThumbnails";
import type { TypedJob } from "../lib/worker.ts";
import { prisma } from "../lib/database.ts";
import { ffprobe, probedRotation } from "../lib/ffmpeg.ts";
import { getOriginalUrl } from "../lib/storage.ts";
import { env } from "../lib/env.ts";

let lightQueue: TypedQueue<typeof Queues.light> | undefined;

/**
 * Media probed before the rotation was stored (rotation null): reads it from the original. A
 * vertical video then gets its seek sprites and shot thumbnails again, in portrait boxes; its
 * proxies stay as they are, they play the same.
 *
 * The rotation is stored first (the renders read it), together with reorientPending: until the
 * renders are queued the media counts as not done, so a retry or the next start queues them
 * even though the rotation is known by then.
 */
export async function reorient(job: TypedJob<typeof Queues.light, "reorient">) {
	const { mediaId } = job.data;
	const media = await prisma.media.findUnique({
		where: { id: mediaId },
		select: {
			reorientPending: true,
			seekSprites: true,
			shotThumbnails: true,
			original: { select: { id: true, width: true, height: true, rotation: true } },
			export: { select: { timelineSnapshot: true } },
		},
	});
	// gone, or done already (a second job for the same media)
	if (!media || (media.original.rotation !== null && !media.reorientPending)) {
		return { portrait: false };
	}

	let video: { width: number; height: number; rotation: number } | null;
	if (media.original.rotation === null) {
		const { streams } = await ffprobe(await getOriginalUrl(mediaId));
		const stream = streams.find((s) => s.codec_type === "video");
		const rotation = stream ? probedRotation(stream) : 0;
		await prisma.media.update({
			where: { id: mediaId },
			data: {
				reorientPending: true,
				original: { update: { rotation } },
			},
		});
		video = stream ? { width: stream.width, height: stream.height, rotation } : null;
	} else {
		// an earlier attempt stored the rotation, but may not have queued the renders
		const { width, height, rotation } = media.original;
		video = width && height ? { width, height, rotation } : null;
	}

	const size = video && displaySize(video);
	const portrait = size !== null && size.height > size.width;
	if (portrait) await queueRenders(mediaId, media);
	await prisma.media.update({ where: { id: mediaId }, data: { reorientPending: false } });
	return { portrait };
}

async function queueRenders(
	mediaId: string,
	media: {
		seekSprites: unknown;
		shotThumbnails: unknown;
		export: { timelineSnapshot: unknown } | null;
	},
) {
	lightQueue ??= getQueue(Queues.light, env);
	const opts = { ...mediaJobRetries, removeOnComplete: 100, removeOnFail: 100 };
	// Only what was there: a media whose processing failed keeps failing the same way
	if (media.seekSprites) {
		// a retry finds the job of an earlier attempt under the same id and adds nothing
		await lightQueue.add(
			"seekSprites",
			{ mediaId },
			{ ...opts, jobId: `reorient-sprites-${mediaId}` },
		);
	}
	if (media.shotThumbnails && media.export?.timelineSnapshot) {
		// a new generation, as when the cuts change: the render publishes it and deletes the old
		// one. A retry starts another one, the generation in the id keeps it from being taken for
		// the earlier attempt's job (which is overtaken then and skips)
		const generation = newShotThumbnailsGeneration();
		await prisma.media.update({
			where: { id: mediaId },
			data: { shotThumbnailsGeneration: generation },
		});
		await lightQueue.add(
			"shotThumbnails",
			{ mediaId, generation },
			{ ...opts, jobId: `reorient-shots-${mediaId}-${generation}` },
		);
	}
}

/**
 * Queues reorient for every processed media from before the rotation was stored, and for those
 * whose renders an earlier attempt may not have queued. Runs at every start; a media is done
 * once its rotation is set and nothing is pending, afterwards it no longer matches.
 */
export async function queueReorientBackfill() {
	const media = await prisma.media.findMany({
		where: {
			OR: [{ status: "COMPLETED", original: { rotation: null } }, { reorientPending: true }],
		},
		select: { id: true },
	});
	if (media.length === 0) return 0;
	lightQueue ??= getQueue(Queues.light, env);
	await lightQueue.addBulk(
		media.map(({ id }) => ({
			name: "reorient" as const,
			data: { mediaId: id },
			opts: {
				jobId: `reorient-${id}`,
				// a failed probe (storage briefly away) gets a few more tries, and after the last
				// one the job is removed: the fixed id would keep the next start from queueing it
				attempts: 3,
				backoff: { type: "exponential", delay: 30_000 },
				removeOnComplete: true,
				removeOnFail: true,
			},
		})),
	);
	return media.length;
}
