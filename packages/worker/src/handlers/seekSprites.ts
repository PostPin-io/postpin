import type { Queues } from "@postpin-io/shared/queue";
import { getPresignedUrl, getS3ObjectPath } from "@postpin-io/shared/storage";
import { hlsInfo } from "@postpin-io/shared/types/HlsIndex";
import type { SeekSprites } from "@postpin-io/shared/types/SeekSprites";
import { orientBox } from "@postpin-io/shared/media/hls";
import * as v from "valibot";
import type { TypedJob } from "../lib/worker.ts";
import { prisma } from "../lib/database.ts";
import { s3Client } from "../lib/storage.ts";
import { env } from "../lib/env.ts";
import { displayedPicture } from "../lib/picture.ts";
import { delegate } from "../lib/delegation.ts";

/** The tiles' long side: 160x90 for 16:9, 90x160 for 9:16 */
const TILE_WIDTH = 160;
const COLUMNS = 10;
const ROWS = 10;

/** Seek previews on the scrub bar: one tile per keyframe of the 480p proxy, 100 tiles per JPEG sheet */
export function seekSprites(job: TypedJob<typeof Queues.light, "seekSprites">, token?: string) {
	return delegate(job, token, {
		step: "seekSprites",
		async prepare(job) {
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

			// width/height are the rendition's 16:9 box; tiles keep that shape and letterbox other
			// aspect ratios. Portrait video gets them turned, also when its proxies sit in landscape
			// boxes (plugins from before portrait boxes). The probe may not be done yet: then the
			// original is asked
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
			const sheets = Math.ceil(hls.segments.length / (COLUMNS * ROWS));
			const keys = Array.from({ length: sheets }, (_, index) =>
				getS3ObjectPath({ mediaId, type: "sprite", index }),
			);
			return {
				input: {
					source: { kind: "proxy", proxyId: proxy.id },
					tile,
					columns: COLUMNS,
					rows: ROWS,
					keys,
				},
				outputs: keys,
			};
		},
		async apply(job, { input }, { sheets }) {
			const proxyId = (input.source as { proxyId: string }).proxyId;
			if (sheets !== input.keys.length) {
				throw new Error(`Expected ${input.keys.length} sheets, got ${sheets}`);
			}
			const proxy = await prisma.mediaFile.findUniqueOrThrow({ where: { id: proxyId } });
			const hls = v.parse(hlsInfo, proxy.hls);
			await prisma.media.update({
				where: { id: job.data.mediaId },
				data: {
					seekSprites: {
						// 2.002s at 23.976: tile i shows the keyframe at the start of segment i
						interval: hls.segments[0]!.duration,
						tileWidth: input.tile.width,
						tileHeight: input.tile.height,
						columns: input.columns,
						rows: input.rows,
						count: hls.segments.length,
						sheets,
					} satisfies SeekSprites,
				},
			});
			// movieBarcode is this job's parent and reads the proxy from here
			return { proxyId };
		},
	});
}
