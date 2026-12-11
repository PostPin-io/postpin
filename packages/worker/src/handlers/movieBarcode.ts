import type { Queues } from "@postpin-io/shared/queue";
import { hlsInfo } from "@postpin-io/shared/types/HlsIndex";
import type { MovieBarcode } from "@postpin-io/shared/types/MovieBarcode";
import * as v from "valibot";
import type { TypedJob } from "../lib/worker.ts";
import { prisma } from "../lib/database.ts";
import { delegate } from "../lib/delegation.ts";

export function movieBarcode(job: TypedJob<typeof Queues.light, "movieBarcode">, token?: string) {
	return delegate(job, token, {
		step: "movieBarcode",
		async prepare(job) {
			// seekSprites is this job's child and passes on the 480p proxy its transcode child wrote
			const [child] = Object.values(await job.getChildrenValues()) as { proxyId: string }[];
			if (!child) throw new Error("movieBarcode needs its seekSprites child");
			const proxy = await prisma.mediaFile.findUniqueOrThrow({ where: { id: child.proxyId } });
			const hls = v.parse(hlsInfo, proxy.hls);
			return {
				input: { source: { kind: "proxy", proxyId: proxy.id }, count: hls.segments.length },
				outputs: [],
			};
		},
		async apply(job, { input }, { colors }) {
			const proxyId = (input.source as { proxyId: string }).proxyId;
			const proxy = await prisma.mediaFile.findUniqueOrThrow({ where: { id: proxyId } });
			const hls = v.parse(hlsInfo, proxy.hls);
			// rgb24: 3 bytes per keyframe, one keyframe per segment
			if (Buffer.from(colors, "base64").length !== input.count * 3) {
				throw new Error(`Expected ${input.count} barcode colors`);
			}
			await prisma.media.update({
				where: { id: job.data.mediaId },
				data: {
					movieBarcode: {
						interval: hls.segments[0]!.duration,
						count: input.count,
						colors,
					} satisfies MovieBarcode,
				},
			});
			return { proxyId };
		},
	});
}
