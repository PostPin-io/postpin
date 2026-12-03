// Subtitle tracks of an export: subtitles (SRT, WebVTT) shown over the video and switched on in
// the player settings. Read in the browser (see @postpin-io/shared/logic/subtitles), placed on the
// video here. Everyone who may watch the export sees them, share guests too; adding or removing a
// track changes the export for everyone, like its timeline, so it needs the upload right.
import { command, query } from "$app/server";
import { error } from "@sveltejs/kit";
import * as v from "valibot";
import { prisma } from "#lib/server/database.ts";
import { authorize } from "#lib/server/org-access.ts";
import { touchExports } from "#lib/server/activity.ts";
import { readExport } from "#lib/server/review-access.ts";
import { isWebUpload } from "@postpin-io/shared/logic/web-upload";
import { CutListError } from "@postpin-io/shared/logic/cut-list";
import {
	placeSubtitleCues,
	SUBTITLE_MAX_CUES,
	type SubtitleCue,
} from "@postpin-io/shared/logic/subtitles";
import type { TimelineSnapshot } from "@postpin-io/shared/types/TimelineSnapshot";

const seconds = v.pipe(v.number(), v.minValue(0), v.maxValue(48 * 3600));
const cuesSchema = v.pipe(
	v.array(v.object({ start: seconds, end: seconds, text: v.pipe(v.string(), v.maxLength(2000)) })),
	v.minLength(1),
	v.maxLength(SUBTITLE_MAX_CUES),
);

/** Members read it with `{ exportId }` only: that is what the commands below refresh */
export const getSubtitleTracks = query(
	v.object({ exportId: v.string(), shareToken: v.optional(v.string()) }),
	async ({ exportId, shareToken }) => {
		await readExport(exportId, shareToken);
		const tracks = await prisma.subtitleTrack.findMany({
			where: { exportId },
			select: { id: true, name: true, cues: true },
			orderBy: { createdAt: "asc" },
		});
		return tracks.map((t) => ({ ...t, cues: t.cues as SubtitleCue[] }));
	},
);

export const importSubtitleTrack = command(
	v.object({
		exportId: v.string(),
		name: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(200)),
		cues: cuesSchema,
	}),
	async ({ exportId, name, cues }) => {
		await authorize("export", "upload", { type: "export", id: exportId });
		const exp = await prisma.export.findUnique({
			where: { id: exportId },
			select: { timelineSnapshot: true, media: { select: { status: true } } },
		});
		const snapshot = exp?.timelineSnapshot as TimelineSnapshot | null | undefined;
		if (!exp?.media || !snapshot) error(409, "The export has no timeline yet");
		// a web upload's length is an estimate until the video is processed
		if (isWebUpload(snapshot) && exp.media.status !== "COMPLETED") {
			error(409, "The video is still being processed");
		}
		const fps = snapshot.frameRate.fpsNumerator / snapshot.frameRate.fpsDenominator;
		let placed: SubtitleCue[];
		try {
			placed = placeSubtitleCues(
				cues.map((c) => ({ ...c, end: Math.max(c.start, c.end) })),
				{
					duration: snapshot.durationFrameCount / fps,
					timelineStart: snapshot.startFrameIndex / fps,
				},
			);
		} catch (e) {
			if (e instanceof CutListError) error(400, e.message);
			throw e;
		}
		const [track] = await prisma.$transaction([
			prisma.subtitleTrack.create({
				data: { exportId, name, cues: placed },
				select: { id: true },
			}),
			prisma.export.update({ where: { id: exportId }, data: { updatedAt: new Date() } }),
		]);
		await getSubtitleTracks({ exportId }).refresh();
		return { id: track.id, cues: placed.length, skipped: cues.length - placed.length };
	},
);

export const deleteSubtitleTrack = command(
	v.object({ exportId: v.string(), trackId: v.string() }),
	async ({ exportId, trackId }) => {
		await authorize("export", "upload", { type: "export", id: exportId });
		const count = await prisma.$transaction(async (tx) => {
			const { count } = await tx.subtitleTrack.deleteMany({ where: { id: trackId, exportId } });
			if (count > 0) await touchExports(tx, [exportId]);
			return count;
		});
		if (count === 0) error(404, "Not found");
		await getSubtitleTracks({ exportId }).refresh();
	},
);
