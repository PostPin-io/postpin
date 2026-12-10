import type { Queues } from "@postpin-io/shared/queue";
import type { Prisma } from "@postpin-io/shared/db";
import { withPlayableLength } from "@postpin-io/shared/logic/ranges";
import { applyProbe, isWebUpload } from "@postpin-io/shared/logic/web-upload";
import type { TimelineSnapshot } from "@postpin-io/shared/types/TimelineSnapshot";
import type { TypedJob } from "../lib/worker.ts";
import { ffprobe, probedRotation, probedTimecode, type ProbeResult } from "../lib/ffmpeg.ts";
import { prisma } from "../lib/database.ts";
import { delegate } from "../lib/delegation.ts";
import { getOriginalUrl } from "../lib/storage.ts";

export async function probe(job: TypedJob<typeof Queues.light, "probe">, token?: string) {
	const { mediaId, late } = job.data;
	// the original that came after its proxies: a quick look here, the review is done already
	if (late) {
		await storeProbe(mediaId, await ffprobe(await getOriginalUrl(mediaId)), false);
		console.log("Done ✅");
		return;
	}
	return delegate(job, token, {
		step: "probe",
		async prepare() {
			// still uploading after its proxies: the client's measurements stand in until then
			const media = await prisma.media.findUnique({
				where: { id: mediaId },
				select: { originalPending: true },
			});
			if (media?.originalPending) return { skip: undefined };
			return { input: { source: { kind: "original" } }, outputs: [] };
		},
		apply: async (job, _prepared, metadata) => {
			// a remote worker's output is what its ffprobe() parsed; a malformed one throws here and
			// the probe runs on the server instead
			if (!Array.isArray(metadata.streams) || typeof metadata.format?.format_name !== "string") {
				throw new Error("not a probe result");
			}
			await storeProbe(job.data.mediaId, metadata);
			console.log("Done ✅");
		},
	});
}

async function storeProbe(mediaId: string, metadata: ProbeResult, snapshot = true) {
	const videoStream = metadata.streams.find((stream) => stream.codec_type === "video");
	const audioStream = metadata.streams.find((stream) => stream.codec_type === "audio");
	await prisma.media.update({
		where: {
			id: mediaId,
		},
		data: {
			original: {
				update: {
					status: "COMPLETED",
					contentType: metadata.format.format_name,
					duration: metadata.format.duration ?? null,
					bitrate: metadata.format.bit_rate ?? null,
					videoCodec: videoStream?.codec_name ?? null,
					width: videoStream?.width ?? null,
					height: videoStream?.height ?? null,
					// phone videos: the player turns the picture, so the review layout needs it too
					// 0 without a display matrix: null is left for media probed before (see reorient)
					rotation: videoStream ? probedRotation(videoStream) : null,
					frameRate: videoStream?.avg_frame_rate || null,
					audioCodec: audioStream?.codec_name ?? null,
					sampleRate: audioStream?.sample_rate ?? null,
					channels: audioStream?.channels ?? null,
					// keep the reservation from init-upload if ffprobe can't tell
					size: metadata.format.size != null ? BigInt(metadata.format.size) : undefined,
				},
			},
		},
	});
	// the snapshot of a late original was timed by the client and may have its cuts already
	if (snapshot) await updateSnapshot(mediaId, metadata);
}

/**
 * Web uploads: replaces the estimates of the upload form with the file's frame rate, start
 * timecode and length, except for values the uploader set.
 * Plugin uploads stay as they are, except for a snapshot without frames (a plugin that saw no
 * clips, like an EffectCraft comp of only shapes and text): it gets the video's length.
 */
async function updateSnapshot(mediaId: string, metadata: ProbeResult) {
	const exp = await prisma.export.findUnique({
		where: { mediaId },
		select: { id: true, timelineSnapshot: true },
	});
	const snapshot = exp?.timelineSnapshot as TimelineSnapshot | null | undefined;
	if (!exp || !snapshot) return;

	const video = metadata.streams.find((stream) => stream.codec_type === "video");
	const durationSeconds = video?.duration ?? metadata.format.duration ?? null;
	let updated: TimelineSnapshot;
	if (isWebUpload(snapshot)) {
		const fps = video?.avg_frame_rate || video?.r_frame_rate || null;
		updated = applyProbe(snapshot, {
			fps,
			timecode: probedTimecode(metadata),
			frameCount: video?.nb_frames ?? null,
			durationSeconds,
		});
	} else {
		if (!snapshot.frameRate) return;
		updated = withPlayableLength(snapshot, durationSeconds);
		if (updated === snapshot) return;
	}
	await prisma.export.update({
		where: { id: exp.id },
		data: { timelineSnapshot: updated as unknown as Prisma.JsonObject },
	});
}
