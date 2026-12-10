import type { Queues } from "@postpin-io/shared/queue";
import { getS3ObjectPath } from "@postpin-io/shared/storage";
import type { TypedJob } from "../lib/worker.ts";
import { prisma } from "../lib/database.ts";
import { delegate } from "../lib/delegation.ts";
import { reviewSource } from "../lib/review-source.ts";

export function thumbnail(job: TypedJob<typeof Queues.light, "thumbnail">, token?: string) {
	return delegate(job, token, {
		step: "thumbnail",
		async prepare(job) {
			const key = getS3ObjectPath({ mediaId: job.data.mediaId, type: "thumbnail" });
			return {
				input: {
					source: await reviewSource(job.data.mediaId),
					key,
					frame: job.data.frame,
					size: job.data.size,
				},
				outputs: [key],
			};
		},
		async apply(job, _prepared, { blurhash }) {
			const data = {
				contentType: "image/png",
				frame: job.data.frame,
				blurhash: typeof blurhash === "string" ? blurhash : null,
				status: "COMPLETED" as const,
			};
			await prisma.thumbnail.upsert({
				where: { mediaId: job.data.mediaId },
				update: data,
				create: { mediaId: job.data.mediaId, ...data },
			});
			console.log("Done ✅");
		},
	});
}
