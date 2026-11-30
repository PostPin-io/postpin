import type { Queues, ThumbnailMessage } from "@postpin-io/shared/queue";
import type { TypedJob } from "../lib/worker.ts";
import { ffmpeg } from "../lib/ffmpeg.ts";
import { getOriginalUrl, s3Client } from "../lib/storage.ts";
import { env } from "../lib/env.ts";
import { Upload } from "@aws-sdk/lib-storage";
import { prisma } from "../lib/database.ts";
import { getS3ObjectPath } from "@postpin-io/shared/storage";
import { blurhashFilter, blurhashOf, blurhashOutput, readAll } from "../lib/blurhash.ts";

function scaleFilter(size: ThumbnailMessage["size"]) {
	// -2 keeps the aspect ratio while rounding to an even number of pixels
	const width = "width" in size ? size.width : -2;
	const height = "height" in size ? size.height : -2;
	return `scale=${width}:${height}`;
}

export async function thumbnail(job: TypedJob<typeof Queues.light, "thumbnail">) {
	const presignedSourceUrl = await getOriginalUrl(job.data.mediaId);
	const targetPath = getS3ObjectPath({ mediaId: job.data.mediaId, type: "thumbnail" });
	// One decode for both: the frame is split, a tiny raw copy for the blurhash goes to fd 3
	const thumbnailStream = ffmpeg(
		[
			"-nostdin",
			"-i",
			presignedSourceUrl,
			"-filter_complex",
			`[0:v]select=eq(n\\,${job.data.frame}),split=2[a][b];` +
				`[a]${scaleFilter(job.data.size)}[full];` +
				`[b]${blurhashFilter}[tiny]`,
			"-map",
			"[full]",
			"-frames:v",
			"1",
			"-f",
			"image2pipe",
			"-c:v",
			"png",
			"pipe:1",
			"-map",
			"[tiny]",
			...blurhashOutput("pipe:3"),
		],
		undefined,
		1,
	);
	// both at once: ffmpeg blocks as soon as either pipe is full
	const [, rgba] = await Promise.all([
		new Upload({
			client: s3Client,
			params: {
				Bucket: env.S3_BUCKET,
				Key: targetPath,
				Body: thumbnailStream.stdout,
				ContentType: "image/png",
			},
		}).done(),
		readAll(thumbnailStream.outputs[0]!),
		thumbnailStream.done,
	]);
	const blurhash = blurhashOf(rgba);

	await prisma.thumbnail.upsert({
		where: {
			mediaId: job.data.mediaId,
		},
		update: {
			contentType: "image/png",
			frame: job.data.frame,
			blurhash,
			status: "COMPLETED",
		},
		create: {
			mediaId: job.data.mediaId,
			contentType: "image/png",
			frame: job.data.frame,
			blurhash,
			status: "COMPLETED",
		},
	});

	console.log("Done ✅");
}
