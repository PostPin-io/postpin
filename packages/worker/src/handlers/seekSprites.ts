import type { Queues } from "@postpin-io/shared/queue";
import type { TypedJob } from "../lib/worker.ts";
import { prisma } from "../lib/database.ts";
import { getPresignedUrl, getS3ObjectPath } from "@postpin-io/shared/storage";
import { hlsInfo } from "@postpin-io/shared/types/HlsIndex";
import type { SeekSprites } from "@postpin-io/shared/types/SeekSprites";
import * as v from "valibot";
import type { Readable } from "node:stream";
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
const TILE_WIDTH = 320;
const COLUMNS = 10;
const ROWS = 10;
/**
 * The small tiles: a quarter of the size (80x45), 400 to a sheet. The client loads them ahead, so
 * a preview shows at once even when a full sheet takes a while over a slow connection
 */
const SMALL_FACTOR = 4;
const SMALL_COLUMNS = 20;
const SMALL_ROWS = 20;

/**
 * Seek previews on the scrub bar: one tile per keyframe of the 480p proxy, in two sizes. 100 tiles
 * per JPEG sheet, 400 per sheet of the small ones
 */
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
	const small = {
		width: Math.round(tile.width / SMALL_FACTOR),
		height: Math.round(tile.height / SMALL_FACTOR),
	};
	const proxyUrl = await getPresignedUrl(s3Client, env, {
		mediaId,
		type: "proxy",
		proxyId: proxy.id,
	});
	// One decode for both sizes; each sheet size goes to a pipe of its own (1 and 3)
	const sheetOutput = (label: string, pipe: string) => [
		"-map",
		`[${label}]`,
		"-fps_mode",
		"passthrough",
		"-c:v",
		"mjpeg",
		"-q:v",
		"5",
		"-f",
		"image2pipe",
		pipe,
	];
	const proc = ffmpeg(
		[
			"-nostdin",
			// keyframes only: the proxy has exactly one per 2s segment, so this decodes about 1 frame in 50
			"-skip_frame",
			"nokey",
			"-i",
			proxyUrl,
			"-filter_complex",
			`[0:v]scale=${tile.width}:${tile.height}:force_original_aspect_ratio=decrease,` +
				`pad=${tile.width}:${tile.height}:(ow-iw)/2:(oh-ih)/2,split[full][small];` +
				`[full]tile=${COLUMNS}x${ROWS}[sheets];` +
				`[small]scale=${small.width}:${small.height},tile=${SMALL_COLUMNS}x${SMALL_ROWS}[smallSheets]`,
			...sheetOutput("sheets", "pipe:1"),
			...sheetOutput("smallSheets", "pipe:3"),
		],
		undefined,
		1,
	);
	// ffmpeg can fail while sheets are still uploading; catch it now so it isn't an unhandled rejection
	const ffmpegResult = proc.done.then(
		() => null,
		(error: unknown) => error,
	);

	// Both pipes read at once: ffmpeg stalls when one of them fills up. A feature has a few dozen
	// sheets, so each pipe uploads its sheets in turn
	const upload = async (stream: Readable, isSmall: boolean) => {
		let index = 0;
		for await (const sheet of splitJPEGs(stream)) {
			await s3Client.putObject({
				Bucket: env.S3_BUCKET,
				Key: getS3ObjectPath({ mediaId, type: "sprite", index, small: isSmall }),
				Body: sheet,
				ContentType: "image/jpeg",
			});
			index++;
		}
		return index;
	};
	const [sheets, smallSheets] = await Promise.all([
		upload(proc.stdout, false),
		upload(proc.outputs[0]!, true),
	]);
	const error = await ffmpegResult;
	if (error) throw error;

	const count = hls.segments.length;
	if (sheets !== Math.ceil(count / (COLUMNS * ROWS))) {
		throw new Error(`Expected sheets for ${count} keyframes, ffmpeg wrote ${sheets}`);
	}
	if (smallSheets !== Math.ceil(count / (SMALL_COLUMNS * SMALL_ROWS))) {
		throw new Error(`Expected small sheets for ${count} keyframes, ffmpeg wrote ${smallSheets}`);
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
				small: {
					tileWidth: small.width,
					tileHeight: small.height,
					columns: SMALL_COLUMNS,
					rows: SMALL_ROWS,
					sheets: smallSheets,
				},
			} satisfies SeekSprites,
		},
	});

	// Rendered again on its own (reorient, the sprites migration): nothing after it measures the images
	if (!job.parent) {
		await storeImageSizes(mediaId).catch((err: unknown) =>
			console.error(`Measuring the images of ${mediaId} failed`, err),
		);
	}

	// movieBarcode is this job's parent and reads the proxy from here
	return { proxyId: proxy.id };
}
