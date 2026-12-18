import * as env from "$app/env/private";
import { importedMarkerCounts } from "@postpin-io/shared/db/cut-list-markers";
import { error } from "@sveltejs/kit";
import { query } from "$app/server";
import { s3PresignClient } from "#lib/server/storage.ts";
import { prisma } from "#lib/server/database.ts";
import { getMediaJobs } from "#lib/server/media.ts";
import { clientUploadOf } from "#lib/server/export-upload.ts";
import { accessChecker, requireMediaAccess } from "#lib/server/org-access.ts";
import { readExport, readMedia, requireTimeline, urlLifetime } from "#lib/server/review-access.ts";
import * as v from "valibot";
import { getPresignedUrl } from "@postpin-io/shared/storage";
import { displayAspect } from "@postpin-io/shared/media/hls";
import { seekSpriteUrls, shotThumbnailUrls } from "#lib/server/media-assets.ts";
import type { MovieBarcode } from "@postpin-io/shared/types/MovieBarcode";
import { withPlayableLength } from "@postpin-io/shared/logic/ranges";
import type { TimelineSnapshot } from "@postpin-io/shared/types/TimelineSnapshot";
import { can } from "#lib/roles.ts";

/**
 * A snapshot without frames (from before the worker filled them in) gets the video's length, so
 * the player always has a timeline to lay out
 */
function playable(snapshot: unknown, videoSeconds: number | null | undefined) {
	return snapshot ? withPlayableLength(snapshot as TimelineSnapshot, videoSeconds) : snapshot;
}

/** Set by the share page: the call is a share-link guest's (see readExport / readMedia) */
const shareToken = v.optional(v.string());

/** Without the timeline panel a guest gets the snapshot's timing, but no clips, names or metadata */
function timingOnly(snapshot: unknown) {
	if (!snapshot) return snapshot;
	return { ...(snapshot as TimelineSnapshot), name: "", tracks: [], mediaItems: [], metadata: {} };
}

export const getExport = query(
	v.object({
		exportId: v.string(),
		projectId: v.optional(v.string()),
		timelineId: v.optional(v.string()),
		shareToken,
	}),
	async ({ projectId, timelineId, exportId, shareToken }) => {
		const reader = await readExport(exportId, shareToken);

		// members: the page's project and timeline must match the export (guests don't know them)
		if (
			reader.kind === "member" &&
			(reader.target.projectId !== projectId || reader.target.timelineId !== timelineId)
		) {
			error(404, "Not found");
		}

		const exp = await prisma.export.findUnique({
			where: { id: exportId },
			include: {
				media: {
					include: {
						original: { omit: { hls: true } },
						proxies: true,
						thumbnail: true,
					},
				},
				timeline: {
					select: {
						name: true,
						project: { select: { name: true, organization: { select: { name: true } } } },
					},
				},
			},
		});
		if (!exp) error(404, "Not found");

		const withoutScores = ({
			sceneScores,
			uploadProgress,
			uploadProgressAt,
			...fields
		}: NonNullable<typeof exp.media>) => ({
			...fields,
			/** the plugin's or PostPin Desktop's upload, as far as it reported */
			clientUpload: clientUploadOf(
				{ status: fields.status, uploadProgress, uploadProgressAt },
				{ guest: reader.kind === "guest" },
			),
			// the byte ranges are only for the playlist routes; the page polls this every second while processing
			proxies: fields.proxies.map(({ hls, ...proxy }) => ({ ...proxy, hasHls: hls !== null })),
			/** Web uploads: the cut sensitivity can be changed (setCutSensitivity) */
			hasSceneScores: sceneScores != null,
			/** width / height as displayed (phone videos turned), picks the review layout */
			aspect: displayAspect(fields.original),
		});
		const media = exp.media && withoutScores(exp.media);
		const hideClips = reader.kind === "guest" && !reader.link.timelinePanelVisible;
		// where the cut list lies is the server's business; whether it worked is the team's
		const { cutListKey, cutListError, timeline, ...fields } = exp;
		// the reader got here through authorize("export", "read"): their grant covers the export
		const mayUpload =
			reader.kind === "member" &&
			can(reader.member.role, "export", "upload", { grant: reader.grant });
		// A new export goes into the timeline: checked there, like the upload itself. A grant on just
		// this export doesn't reach it
		const mayUploadToTimeline =
			mayUpload &&
			(await accessChecker(reader.member))("export", "upload", {
				projectId: reader.target.projectId,
				timelineId: reader.target.timelineId,
			});
		// Guests: the share link decides, by showing its marker panel or not
		const mayAddMarkers =
			reader.kind === "guest" ||
			can(reader.member.role, "marker", "create", { grant: reader.grant });
		return {
			...fields,
			media,
			cutList: cutListKey === null || reader.kind === "guest" ? null : { error: cutListError },
			/** Where the export lies, e.g. for the marker export's heading; guests don't see the team's names */
			location:
				reader.kind === "guest"
					? null
					: {
							organization: timeline.project.organization.name,
							project: timeline.project.name,
							timeline: timeline.name,
						},
			/** Markers imported from timeline data, by format; the team's business only */
			importedMarkers:
				reader.kind === "guest" ? null : await importedMarkerCounts(prisma, exportId),
			canChangeCuts: mayUpload,
			/** May add and remove subtitle tracks of this export */
			canEditSubtitles: mayUpload,
			/** May upload a new export into this export's timeline (a video dropped on the page) */
			canUpload: mayUploadToTimeline,
			/**
			 * May add markers here (and paste and import them). Without it, a Viewer, the review only
			 * shows them: no add button, no M, no editor
			 */
			canCreateMarkers: mayAddMarkers,
			/** May import markers from timeline data, see importCutList */
			canImportMarkers: reader.kind === "member" && mayAddMarkers,
			timelineSnapshot: playable(
				hideClips ? timingOnly(exp.timelineSnapshot) : exp.timelineSnapshot,
				exp.media?.original?.duration,
			) as typeof exp.timelineSnapshot,
		};
	},
);

export const getProcessingJobs = query(v.object({ mediaId: v.string() }), async ({ mediaId }) => {
	await requireMediaAccess(mediaId);
	return await getMediaJobs(mediaId);
});

export const getUrl = query(
	v.object({
		mediaId: v.string(),
		type: v.picklist(["original", "proxy", "thumbnail"]),
		proxyId: v.optional(v.string()),
		shareToken,
	}),
	async ({ shareToken, ...object }) => {
		const reader = await readMedia(object.mediaId, shareToken);
		// guests stream HLS; the original and single proxy files stay with the team
		if (reader.kind === "guest" && object.type !== "thumbnail") error(403, "Not shared");
		return await getPresignedUrl(s3PresignClient, env, object, "get", urlLifetime(reader));
	},
);

export const getSeekSprites = query(
	v.object({ mediaId: v.string(), shareToken }),
	async ({ mediaId, shareToken }) => {
		const reader = await readMedia(mediaId, shareToken);
		return (
			(await seekSpriteUrls(mediaId, urlLifetime(reader))) ?? error(404, "Seek sprites not found")
		);
	},
);

export const getShotThumbnails = query(
	v.object({
		mediaId: v.string(),
		shareToken,
		/**
		 * The published generation the caller saw on the export. Not read here: it makes every
		 * generation its own cached query, so a new render never shows the URLs of the one before,
		 * whose images are deleted.
		 */
		generation: v.optional(v.string()),
	}),
	async ({ mediaId, shareToken }) => {
		const reader = await readMedia(mediaId, shareToken);
		requireTimeline(reader);
		return (
			(await shotThumbnailUrls(mediaId, urlLifetime(reader))) ??
			error(404, "Shot thumbnails not found")
		);
	},
);

export const getMovieBarcode = query(
	v.object({ mediaId: v.string(), shareToken }),
	async ({ mediaId, shareToken }) => {
		requireTimeline(await readMedia(mediaId, shareToken));
		const media = await prisma.media.findUniqueOrThrow({
			where: { id: mediaId },
			select: { movieBarcode: true },
		});
		return media.movieBarcode as MovieBarcode | null;
	},
);
