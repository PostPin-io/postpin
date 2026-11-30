import { getQueue, Queues, type TypedQueue } from "@postpin-io/shared/queue";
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
 */
export async function reorient(job: TypedJob<typeof Queues.light, "reorient">) {
	const { mediaId } = job.data;
	const media = await prisma.media.findUnique({
		where: { id: mediaId },
		select: {
			seekSprites: true,
			shotThumbnails: true,
			original: { select: { id: true, rotation: true } },
			export: { select: { timelineSnapshot: true } },
		},
	});
	// gone, or done already (a second job for the same media)
	if (!media || media.original.rotation !== null) return { portrait: false };

	const { streams } = await ffprobe(await getOriginalUrl(mediaId));
	const video = streams.find((stream) => stream.codec_type === "video");
	const rotation = video ? probedRotation(video) : 0;
	await prisma.mediaFile.update({ where: { id: media.original.id }, data: { rotation } });
	if (!video) return { portrait: false };

	const size = displaySize({ width: video.width, height: video.height, rotation });
	if (size.height <= size.width) return { portrait: false };

	lightQueue ??= getQueue(Queues.light, env);
	const opts = { removeOnComplete: 100, removeOnFail: 100 };
	// Only what was there: a media whose processing failed keeps failing the same way
	if (media.seekSprites) {
		await lightQueue.add(
			"seekSprites",
			{ mediaId },
			{ ...opts, jobId: `reorient-sprites-${mediaId}` },
		);
	}
	if (media.shotThumbnails && media.export?.timelineSnapshot) {
		// a new generation, as when the cuts change: the render publishes it and deletes the old one
		const generation = newShotThumbnailsGeneration();
		await prisma.media.update({
			where: { id: mediaId },
			data: { shotThumbnailsGeneration: generation },
		});
		await lightQueue.add(
			"shotThumbnails",
			{ mediaId, generation },
			{ ...opts, jobId: `reorient-shots-${mediaId}` },
		);
	}
	return { portrait: true };
}

/**
 * Queues reorient for every processed media from before the rotation was stored. Runs at every
 * start; each media is checked once, afterwards its rotation is set and it no longer matches.
 */
export async function queueReorientBackfill() {
	const media = await prisma.media.findMany({
		where: { status: "COMPLETED", original: { rotation: null } },
		select: { id: true },
	});
	if (media.length === 0) return 0;
	lightQueue ??= getQueue(Queues.light, env);
	await lightQueue.addBulk(
		media.map(({ id }) => ({
			name: "reorient" as const,
			data: { mediaId: id },
			opts: { jobId: `reorient-${id}`, removeOnComplete: true, removeOnFail: 100 },
		})),
	);
	return media.length;
}
