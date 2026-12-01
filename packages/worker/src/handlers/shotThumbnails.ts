import type { Queues } from "@postpin-io/shared/queue";
import type { TypedJob } from "../lib/worker.ts";
import { prisma } from "../lib/database.ts";
import { deleteShotThumbnails, getPresignedUrl, getS3ObjectPath } from "@postpin-io/shared/storage";
import { ffmpeg } from "../lib/ffmpeg.ts";
import { displayedPicture } from "../lib/picture.ts";
import { s3Client } from "../lib/storage.ts";
import { env } from "../lib/env.ts";
import { storeImageSizes } from "../lib/image-sizes.ts";
import { getShots, type Shot } from "@postpin-io/shared/logic/shots";
import type { TimelineSnapshot } from "@postpin-io/shared/types/TimelineSnapshot";
import { Upload } from "@aws-sdk/lib-storage";
import { secondsAtFrame } from "@postpin-io/shared/logic/timecode";
import type { ShotThumbnails } from "@postpin-io/shared/types/ShotThumbnails";
import type { Readable } from "node:stream";
import { orientBox } from "@postpin-io/shared/media/hls";
import { BLURHASH_WIDTH, blurhashOf, blurhashOutput, readAll } from "../lib/blurhash.ts";

const WIDTH = 320;
const HEIGHT = 180;
// For big tiles in the shot grid; the page only loads it when a tile is wider than the small one
const LARGE_WIDTH = 1280;
const LARGE_HEIGHT = 720;
// each ffmpeg only range-requests around its seek point, so a few in parallel stay cheap
const CONCURRENCY = 4;
/** How often the images that are ready so far are published, so the page can show them */
export const PROGRESS_INTERVAL_MS = 1000;

const letterbox = (width: number, height: number) =>
	`scale=${width}:${height}:force_original_aspect_ratio=decrease,` +
	`pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2`;

const jpegOutput = (pipe: string) => [
	"-frames:v",
	"1",
	"-c:v",
	"mjpeg",
	"-q:v",
	"4",
	"-f",
	"image2pipe",
	pipe,
];

/**
 * Two JPEGs per shot of the export's timeline snapshot, a small and a large one, letterboxed into
 * 16:9 boxes, or 9:16 ones for portrait video.
 *
 * Changing the cuts queues a new render while older ones may still run. Each render is a
 * generation with its own S3 keys, and only the media's current shotThumbnailsGeneration
 * publishes; a render that was overtaken deletes its images instead. The snapshot and the
 * generation are read together and changed together, so the shots always fit the generation.
 */
export async function shotThumbnails(job: TypedJob<typeof Queues.light, "shotThumbnails">) {
	const { mediaId } = job.data;
	// Jobs queued before generations existed (an update while media were processing) have none.
	// They belong to media without one and use the keys without a generation, as before.
	const generation: string | null = job.data.generation ?? null;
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
		return;
	}
	if (!exprt.timelineSnapshot) throw new Error("shotThumbnails needs a timeline snapshot");
	const snapshot = exprt.timelineSnapshot as unknown as TimelineSnapshot;
	const shots = getShots(snapshot);
	const presignedSourceUrl = await getPresignedUrl(s3Client, env, { mediaId, type: "original" });
	// landscape boxes when even the original can't tell
	const picture = (await displayedPicture(
		exprt.media?.original,
		async () => presignedSourceUrl,
	)) ?? {
		width: 16,
		height: 9,
	};
	const small = orientBox({ width: WIDTH, height: HEIGHT }, picture);
	const large = orientBox({ width: LARGE_WIDTH, height: LARGE_HEIGHT }, picture);
	// The raw copy for the blurhash, in the box of the others
	const tiny = {
		width: BLURHASH_WIDTH,
		height: Math.round((BLURHASH_WIDTH * small.height) / small.width),
	};

	/** By shot index, filled in as the shots finish */
	const blurhashes: (string | null)[] = Array.from({ length: shots.length }, () => null);

	async function render(shot: Shot) {
		// One seek and decode for all sizes: the frame is split, the large one goes to fd 3, a
		// tiny raw copy in the same 16:9 box for the blurhash to fd 4
		const thumbnailStream = ffmpeg(
			[
				"-nostdin",
				// -ss before -i seeks to the keyframe before, then decodes up to the exact frame
				"-ss",
				`${secondsAtFrame(shot.thumbnailFrame, snapshot)}`,
				"-i",
				presignedSourceUrl,
				"-filter_complex",
				`[0:v]split=3[a][b][c];[a]${letterbox(small.width, small.height)}[small];` +
					`[b]${letterbox(large.width, large.height)}[large];` +
					`[c]${letterbox(tiny.width, tiny.height)},format=rgba[tiny]`,
				"-map",
				"[small]",
				...jpegOutput("pipe:1"),
				"-map",
				"[large]",
				...jpegOutput("pipe:3"),
				"-map",
				"[tiny]",
				...blurhashOutput("pipe:4"),
			],
			undefined,
			2,
		);
		const upload = (Body: Readable, large: boolean) =>
			new Upload({
				client: s3Client,
				params: {
					Bucket: env.S3_BUCKET,
					Key: getS3ObjectPath({
						mediaId,
						type: "shotThumbnails",
						generation: generation ?? undefined,
						index: shot.index,
						large,
					}),
					Body,
					ContentType: "image/jpeg",
				},
			}).done();
		// all at once: ffmpeg blocks as soon as any pipe is full
		const [, , rgba] = await Promise.all([
			upload(thumbnailStream.stdout, false),
			upload(thumbnailStream.outputs[0]!, true),
			readAll(thumbnailStream.outputs[1]!),
			thumbnailStream.done,
		]);
		blurhashes[shot.index] = blurhashOf(rgba);
	}

	/**
	 * Conditional: a newer render may have been requested while this one ran. `ready` while it
	 * still runs. Resolves with whether this render is still the current one.
	 */
	const publish = async (ready?: number) => {
		const { count } = await prisma.media.updateMany({
			where: { id: mediaId, shotThumbnailsGeneration: generation },
			data: {
				shotThumbnails: {
					count: shots.length,
					width: small.width,
					height: small.height,
					large,
					// a copy: the renders still running keep filling in the array
					blurhashes: [...blurhashes],
					...(generation && { generation }),
					...(ready !== undefined && { ready }),
				} satisfies ShotThumbnails,
			},
		});
		return count > 0;
	};

	// The shots are taken in order, but finish in any order: what the page can show is the
	// unbroken run from the first shot, at most CONCURRENCY - 1 behind
	let next = 0;
	let done = 0;
	const finished = new Set<number>();
	let ready = 0;
	let publishedReady = 0;
	let lastPublish = Date.now();
	let overtaken = false;
	const reportProgress = async () => {
		while (finished.has(ready)) ready++;
		if (ready === publishedReady || ready === shots.length) return;
		if (Date.now() - lastPublish < PROGRESS_INTERVAL_MS) return;
		lastPublish = Date.now();
		publishedReady = ready;
		// a newer render took over: stop rendering images nobody will see
		if (!(await publish(ready))) overtaken = true;
	};

	await Promise.all(
		Array.from({ length: Math.min(CONCURRENCY, shots.length) }, async () => {
			while (next < shots.length && !overtaken) {
				const shot = shots[next++]!;
				await render(shot);
				finished.add(shot.index);
				await job.updateProgress(++done / shots.length);
				await reportProgress();
			}
		}),
	);

	const published = !overtaken && (await publish());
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
		await deleteShotThumbnails(s3Client, env, mediaId, (g) => g === null || g < generation).catch(
			(err: unknown) => console.error(`Deleting old shot thumbnails of ${mediaId} failed`, err),
		);
	}
	// After the cleanup, so the old images aren't counted. setMediaProcessingDone measures after
	// the first processing, but a render after changing the cuts runs on its own. A failed
	// measurement only leaves the storage stats behind; the thumbnails are fine.
	await storeImageSizes(mediaId).catch((err: unknown) =>
		console.error(`Measuring the images of ${mediaId} failed`, err),
	);
}
