import type { Queues } from "@postpin-io/shared/queue";
import { getS3ObjectPath, getObjectSize } from "@postpin-io/shared/storage";
import { displaySize, hlsDuration, selectRenditions } from "@postpin-io/shared/media/hls";
import type { TypedJob } from "../lib/worker.ts";
import { getOriginalUrl, s3Client } from "../lib/storage.ts";
import { env } from "../lib/env.ts";
import { prisma } from "../lib/database.ts";
import { ffprobe } from "../lib/ffmpeg.ts";
import { delegate } from "../lib/delegation.ts";
import { checkProxy } from "./verifyProxies.ts";

type TranscodeJob = TypedJob<typeof Queues.heavy, "transcode">;

/**
 * Encodes the renditions of a media in one ffmpeg run, which decodes the original only once.
 * Renditions larger than the original are skipped, so a 720p export gets 720p and 480p only.
 */
export function transcode(job: TranscodeJob, token?: string) {
	return delegate(job, token, {
		step: "transcode",
		// every core: local transcodes run one at a time, remote ones don't wait for them
		exclusive: true,
		async prepare(job) {
			const { mediaId, audio } = job.data;
			const { streams } = await ffprobe(await getOriginalUrl(mediaId));
			const video = streams.find((stream) => stream.codec_type === "video");
			if (!video) throw new Error("The original has no video stream");
			const size = displaySize({
				width: video.width,
				height: video.height,
				rotation: video.side_data_list?.find((data) => data.rotation !== undefined)?.rotation,
			});
			const renditions = selectRenditions(size, job.data.renditions);
			if (renditions.length === 0) throw new Error("transcode needs at least one rendition");

			const proxies = await prisma.$transaction(
				renditions.map((rendition) =>
					prisma.mediaFile.upsert({
						where: {
							proxyOfId_width_height_bitrate: {
								proxyOfId: mediaId,
								width: rendition.width,
								height: rendition.height,
								bitrate: rendition.bitRate,
							},
						},
						update: { status: "PROCESSING" },
						create: {
							proxyOfId: mediaId,
							contentType: "video/mp4",
							bitrate: rendition.bitRate,
							videoCodec: rendition.codec,
							width: rendition.width,
							height: rendition.height,
							audioCodec: audio.codec,
							status: "PROCESSING",
						},
					}),
				),
			);
			const keys = proxies.map((proxy) =>
				getS3ObjectPath({ mediaId, type: "proxy", proxyId: proxy.id }),
			);
			return {
				input: {
					source: { kind: "original" },
					renditions: renditions.map((rendition, i) => ({
						width: rendition.width,
						height: rendition.height,
						bitRate: rendition.bitRate,
						key: keys[i]!,
						proxyId: proxies[i]!.id,
					})),
					hasAudio: streams.some((stream) => stream.codec_type === "audio"),
					audioBitRate: audio.bitRate,
				},
				outputs: keys,
			};
		},
		async apply(job, { input }, output, remote) {
			const { mediaId, audio } = job.data;
			const { renditions } = input;
			if (output.proxies.length !== renditions.length) {
				throw new Error(`Expected ${renditions.length} proxies, got ${output.proxies.length}`);
			}
			// a remote worker's word isn't enough: what the bucket has must be what it reports
			const sizes = remote
				? await Promise.all(
						renditions.map((r) =>
							getObjectSize(s3Client, env, { mediaId, type: "proxy", proxyId: r.proxyId }),
						),
					)
				: output.proxies.map((proxy) => proxy.bytes);
			await prisma.$transaction(
				output.proxies.map((result, i) =>
					prisma.mediaFile.update({
						where: { id: renditions[i]!.proxyId },
						data: {
							status: "COMPLETED",
							hls: result.hls,
							codecs: result.codecs,
							size: BigInt(sizes[i] ?? result.bytes),
							duration: hlsDuration(result.hls),
							audioCodec: result.hasAudio ? audio.codec : null,
						},
					}),
				),
			);
			if (remote) {
				const original = await ffprobe(await getOriginalUrl(mediaId));
				const proxies = await prisma.mediaFile.findMany({
					where: { id: { in: renditions.map((r) => r.proxyId) } },
					select: {
						id: true,
						width: true,
						height: true,
						size: true,
						duration: true,
						audioCodec: true,
					},
				});
				const problems = (
					await Promise.all(proxies.map((proxy) => checkProxy(mediaId, proxy, original)))
				).flat();
				if (problems.length > 0) {
					await prisma.mediaFile.updateMany({
						where: { id: { in: proxies.map((p) => p.id) } },
						data: { status: "PROCESSING" },
					});
					throw new Error(problems.join("; "));
				}
			}
			await job.updateProgress(1);
			// parent jobs (seek sprites, barcode) work off the smallest proxy, it's the quickest to read
			const smallest = renditions.reduce(
				(min, rendition, i) => (rendition.height < renditions[min]!.height ? i : min),
				0,
			);
			return { proxyId: renditions[smallest]!.proxyId };
		},
	});
}
