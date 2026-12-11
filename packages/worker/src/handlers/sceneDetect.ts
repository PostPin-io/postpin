import type { Queues } from "@postpin-io/shared/queue";
import type { Prisma } from "@postpin-io/shared/db";
import { applyCuts, isWebUpload } from "@postpin-io/shared/logic/web-upload";
import type { SceneScores } from "@postpin-io/shared/types/SceneScores";
import type { TimelineSnapshot } from "@postpin-io/shared/types/TimelineSnapshot";
import { parseSceneScores } from "@postpin-io/shared/media/scene-detect";
import type { TypedJob } from "../lib/worker.ts";
import { prisma } from "../lib/database.ts";
import { delegate } from "../lib/delegation.ts";
import { reviewSource } from "../lib/review-source.ts";

const webUploadSnapshot = async (mediaId: string) => {
	const exp = await prisma.export.findUniqueOrThrow({
		where: { mediaId },
		select: { id: true, timelineSnapshot: true },
	});
	const snapshot = exp.timelineSnapshot as TimelineSnapshot | null;
	if (!isWebUpload(snapshot)) throw new Error("sceneDetect only works on web uploads");
	return { exportId: exp.id, snapshot };
};

/**
 * Web uploads only: finds the cuts in the original. Stores every score, so the sensitivity can be
 * changed later without analysing again, and splits the snapshot into shots at the chosen level.
 * Runs after probe, which settled the frame rate and the length.
 */
export function sceneDetect(job: TypedJob<typeof Queues.light, "sceneDetect">, token?: string) {
	return delegate(job, token, {
		step: "sceneDetect",
		async prepare(job) {
			await webUploadSnapshot(job.data.mediaId);
			return { input: { source: await reviewSource(job.data.mediaId) }, outputs: [] };
		},
		async apply(job, _prepared, { output }) {
			const { mediaId } = job.data;
			if (typeof output !== "string") throw new Error("no scene detection output");
			// read again: the probe before may have changed the frame rate
			const { exportId, snapshot } = await webUploadSnapshot(mediaId);
			const sceneScores: SceneScores = {
				scores: parseSceneScores(output, snapshot.frameRate),
			};
			await prisma.media.update({
				where: { id: mediaId },
				data: { sceneScores: sceneScores as unknown as Prisma.JsonObject },
			});
			const cut = applyCuts(snapshot, sceneScores, snapshot.metadata.cutLevel);
			await prisma.export.update({
				where: { id: exportId },
				data: { timelineSnapshot: cut as unknown as Prisma.JsonObject },
			});
			console.log(`Found ${cut.tracks[0]?.clips.length ?? 0} shots in ${mediaId} ✅`);
		},
	});
}
