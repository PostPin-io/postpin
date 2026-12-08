import type { Queues } from "@postpin-io/shared/queue";
import type { TypedJob } from "../lib/worker.ts";
import { prisma } from "../lib/database.ts";
import { getPresignedUrl, getS3ObjectPath } from "@postpin-io/shared/storage";
import { hlsInfo } from "@postpin-io/shared/types/HlsIndex";
import type { SeekSprites } from "@postpin-io/shared/types/SeekSprites";
import * as v from "valibot";
import { ffmpeg } from "../lib/ffmpeg.ts";
import { splitJPEGs } from "../lib/image.ts";
import { s3Client } from "../lib/storage.ts";
import { env } from "../lib/env.ts";
import { orientBox } from "@postpin-io/shared/media/hls";
import { displayedPicture } from "../lib/picture.ts";
import { storeImageSizes } from "../lib/image-sizes.ts";

/**
 * The tiles' long side: 320x180 for 16:9, 180x320 for 9:16. The scrub bar shows them at half that
 * (160 CSS pixels), so they stay sharp on HiDPI screens and scaled up as a seek's stand-in
 */
export const TILE_WIDTH = 320;
const COLUMNS = 10;
const ROWS = 10;

/** Seek previews on the scrub bar: one tile per keyframe of the 480p proxy, 100 tiles per JPEG sheet */
export async function seekSprites(job: TypedJob<typeof Queues.light, "seekSprites">) {
	const { mediaId } = job.data;
	// the transcode is this job's child when the server encodes, and returns its smallest proxy
	const [child] = Object.values(await job.getChildrenValues()) as { proxyId: string }[];
	// without a transcode child the plugin uploaded the proxies already
	const proxy = child
		? await prisma.mediaFile.findUniqueOrThrow({ where: { id: child.proxyId } })
		: await prisma.mediaFile.findFirstOrThrow({
				where: { proxyOfId: mediaId, status: "COMPLETED" },
				orderBy: { height: "asc" },
			});
	const hls = v.parse(hlsInfo, proxy.hls);

	// width/height are the rendition's 16:9 box; tiles keep that shape and letterbox other aspect
	// ratios. Portrait video gets them turned, also when its proxies sit in landscape boxes (plugins
	// from before portrait boxes). The probe may not be done yet: then the original is asked
	const original = await prisma.mediaFile.findFirst({
		where: { originalOf: { id: mediaId } },
		select: { width: true, height: true, rotation: true },
	});
	const picture = (await displayedPicture(original, () =>
		getPresignedUrl(s3Client, env, { mediaId, type: "original" }),
	)) ?? { width: proxy.width!, height: proxy.height! };
	const landscapeBox =
		proxy.width! >= proxy.height!
			? { width: proxy.width!, height: proxy.height! }
			: { width: proxy.height!, height: proxy.width! };
	const tile = orientBox(
		{
			width: TILE_WIDTH,
			height: Math.round((TILE_WIDTH * landscapeBox.height) / landscapeBox.width / 2) * 2,
		},
		picture,
	);
	const proxyUrl = await getPresignedUrl(s3Client, env, {
		mediaId,
		type: "proxy",
		proxyId: proxy.id,
	});
	const proc = ffmpeg([
		"-nostdin",
		// keyframes only: the proxy has exactly one per 2s segment, so this decodes about 1 frame in 50
		"-skip_frame",
		"nokey",
		"-i",
		proxyUrl,
		"-vf",
		`scale=${tile.width}:${tile.height}:force_original_aspect_ratio=decrease,` +
			`pad=${tile.width}:${tile.height}:(ow-iw)/2:(oh-ih)/2,tile=${COLUMNS}x${ROWS}`,
		"-fps_mode",
		"passthrough",
		"-c:v",
		"mjpeg",
		"-q:v",
		"5",
		"-f",
		"image2pipe",
		"pipe:1",
	]);
	// ffmpeg can fail while sheets are still uploading; catch it now so it isn't an unhandled rejection
	const ffmpegResult = proc.done.then(
		() => null,
		(error: unknown) => error,
	);

	let sheets = 0;
	// one sheet covers 200s, so even a feature has only a few dozen; uploading them in turn keeps it simple
	for await (const sheet of splitJPEGs(proc.stdout)) {
		await s3Client.putObject({
			Bucket: env.S3_BUCKET,
			Key: getS3ObjectPath({ mediaId, type: "sprite", index: sheets }),
			Body: sheet,
			ContentType: "image/jpeg",
		});
		sheets++;
	}
	const error = await ffmpegResult;
	if (error) throw error;

	const count = hls.segments.length;
	if (sheets !== Math.ceil(count / (COLUMNS * ROWS))) {
		throw new Error(`Expected sheets for ${count} keyframes, ffmpeg wrote ${sheets}`);
	}

	await prisma.media.update({
		where: { id: mediaId },
		data: {
			seekSprites: {
				// 2.002s at 23.976: tile i shows the keyframe at the start of segment i
				interval: hls.segments[0]!.duration,
				tileWidth: tile.width,
				tileHeight: tile.height,
				columns: COLUMNS,
				rows: ROWS,
				count,
				sheets,
			} satisfies SeekSprites,
		},
	});

	// Rendered again on its own (reorient, sharper sprites): nothing after it measures the images
	if (!job.parent) {
		await storeImageSizes(mediaId).catch((err: unknown) =>
			console.error(`Measuring the images of ${mediaId} failed`, err),
		);
	}

	// movieBarcode is this job's parent and reads the proxy from here
	return { proxyId: proxy.id };
}
