import { prisma } from "#lib/server/database.ts";
import { command, getRequestEvent, query } from "$app/server";
import { Prisma } from "@postpin-io/shared/db";
import { error } from "@sveltejs/kit";
import { shareLinkCategory } from "#lib/server/share-links.ts";
import { readExport, requireMarkers } from "#lib/server/review-access.ts";
import { markersKey, responsesKey, scopeOf } from "./marker-scope.ts";
import { notifyCategories, notifyMarkers, notifyResponses } from "#lib/server/live.ts";
import { deleteMarkersRecorded } from "#lib/server/marker-sets.ts";
import { markerChanged, touchProject } from "#lib/server/activity.ts";
import {
	arrive,
	leave,
	moveInHistory,
	ownerWhere,
	recordStep,
	type Actor,
} from "#lib/server/marker-history.ts";
import { requireShareGuest } from "#lib/server/share-guests.ts";

import {
	accessChecker,
	accessibleExports,
	authorize,
	authorizeMarkers,
} from "#lib/server/org-access.ts";

import { can } from "#lib/roles.ts";
import { userHue } from "#lib/user-color.ts";

import * as v from "valibot";
import {
	isReservedCategoryName,
	RESERVED_CATEGORY_NAME,
} from "@postpin-io/shared/logic/marker-categories";
import { isInTimeline, timelineBounds, type FrameRange } from "@postpin-io/shared/logic/ranges";
import {
	fitToTimeline,
	frameScale,
	isPartlyInTimeline,
	placePasted,
	sameFrameRate,
} from "@postpin-io/shared/logic/paste";
import {
	DEFAULT_POINTER_COLOR,
	MAX_POINTERS_PER_MARKER,
	pointerColorSchema,
	pointerGeometrySchema,
} from "@postpin-io/shared/logic/pointers";

const MAX_BULK = 500;
/** Bulk actions write one marker at a time, and the undo step reads them all twice */
const BULK_TRANSACTION = { timeout: 60_000, maxWait: 10_000 };

type Tx = Prisma.TransactionClient;

const authorSelect = { select: { id: true, name: true, image: true } } as const;

/** The author with the color they're known by (user-color.ts) */
const withHue = <T extends { id: string }>(author: T | null) =>
	author && { ...author, hue: userHue(author.id) };
/**
 * The author as guests see them: name and color, not their id or picture. Typed like the team's
 * author, so both branches return the same type
 */
const forGuests = (author: { id: string; name: string } | null) =>
	author && { id: "", name: author.name, image: null as string | null, hue: userHue(author.id) };

// ─── Helpers ────────────────────────────────────────────────────────────────

async function assertCategoriesInProject(categoryIds: string[], projectId: string | null) {
	if (!projectId) error(404, "Not found");
	const unique = [...new Set(categoryIds)];
	const count = await prisma.category.count({ where: { id: { in: unique }, projectId } });
	if (count !== unique.length) error(404, "Not found");
}

/**
 * Markers must sit on the export's timeline from their first to their last frame.
 * Exports without a snapshot (yet) have no known range and are not checked.
 */
async function assertRangesInTimeline(exportId: string, ranges: FrameRange[]) {
	const exp = await prisma.export.findUnique({
		where: { id: exportId },
		select: { timelineSnapshot: true },
	});
	const timeline = v.safeParse(timelineRange, exp?.timelineSnapshot);
	if (!timeline.success) return;
	if (ranges.some((r) => !isInTimeline(r, timeline.output))) {
		const { first, last } = timelineBounds(timeline.output);
		error(400, `Marker outside the timeline (${first}–${last})`);
	}
}
const timelineRange = v.object({ startFrameIndex: v.number(), durationFrameCount: v.number() });

/**
 * Whether an edit moves or resizes the marker. Only those are checked against the timeline: a
 * plugin sync can bring markers outside the export's range (the NLE timeline runs on past the
 * render), and renaming or recategorizing them must still work.
 */
const rangeChanged = (before: FrameRange, next: { frame: number; duration?: number }) =>
	next.frame !== before.frame || (next.duration !== undefined && next.duration !== before.duration);
/** Length in frames, 0 = point marker */
const duration = v.pipe(v.number(), v.integer(), v.minValue(0));
/** Set by the share page: the call is a share-link guest's (see readExport) */
const shareToken = v.optional(v.string());

/** Responses a guest may write in all, so a leaked link can't fill the table */
const MAX_GUEST_RESPONSES = 1000;
/** Long enough for any note; keeps a single response from filling the panel */
const RESPONSE_MAX_LENGTH = 10_000;

/** Standard links show the export's shared markers; a screening's guests watch unbiased */
const showsSharedMarkers = (link: { kind: string }) => link.kind === "STANDARD";

/** For guestVisible: the export of the link a marker's guest came through */
const guestLinkSelect = { select: { shareLink: { select: { exportId: true } } } } as const;

/**
 * Whether the guests of the export's share links see a marker: all do while it's shared, else its
 * guest does. Not once a cut took it to another export: their link is to the one it came from
 */
const guestVisible = (m: {
	exportId: string;
	shared: boolean;
	guest: { shareLink: { exportId: string } } | null;
}) => m.shared || m.guest?.shareLink.exportId === m.exportId;

/**
 * A marker the guest sees (their own, or a shared one on a standard link), else 404: any other
 * marker looks like it doesn't exist.
 */
async function guestVisibleMarker(id: string, token: string) {
	const marker = await prisma.marker.findUnique({
		where: { id },
		select: { exportId: true, guestId: true, shared: true },
	});
	if (!marker) error(404, "Not found");
	const reader = await readExport(marker.exportId, token);
	if (reader.kind !== "guest") error(404, "Not found");
	const own = marker.guestId === reader.guest.id;
	if (!own && !(marker.shared && showsSharedMarkers(reader.link))) error(404, "Not found");
	requireMarkers(reader);
	return { reader, marker, own };
}

/**
 * A guest's own marker on the linked export, else 404: someone else's marker
 * (another guest's or the team's) looks like it doesn't exist.
 */
async function guestMarker(id: string, token: string) {
	const marker = await prisma.marker.findUnique({
		where: { id },
		select: { exportId: true, guestId: true, duration: true },
	});
	if (!marker) error(404, "Not found");
	const reader = await readExport(marker.exportId, token);
	if (reader.kind !== "guest" || marker.guestId !== reader.guest.id) error(404, "Not found");
	requireMarkers(reader);
	return { reader, exportId: marker.exportId, duration: marker.duration };
}

/**
 * Same project → keep the category.
 * Other project → category with the same name there, else the fallback.
 */
async function mapCategories(
	markers: { categoryId: string; category: { name: string; projectId: string } }[],
	targetProjectId: string,
	fallbackCategoryId: string,
) {
	const foreignNames = [
		...new Set(
			markers.filter((m) => m.category.projectId !== targetProjectId).map((m) => m.category.name),
		),
	];
	const byName = new Map(
		(foreignNames.length
			? await prisma.category.findMany({
					where: { projectId: targetProjectId, name: { in: foreignNames } },
					select: { id: true, name: true },
				})
			: []
		).map((c) => [c.name, c.id]),
	);

	return (m: (typeof markers)[number]) =>
		m.category.projectId === targetProjectId
			? m.categoryId
			: (byName.get(m.category.name) ?? fallbackCategoryId);
}

const pointerSelect = {
	id: true,
	kind: true,
	x: true,
	y: true,
	width: true,
	height: true,
	color: true,
} as const;

// ─── Marker: Queries ────────────────────────────────────────────────────────
export const getMarkers = query(
	v.union([v.string(), v.object({ exportId: v.string(), shareToken: v.string() })]),
	async (key) => {
		const { exportId, shareToken } = scopeOf(key);
		const reader = await readExport(exportId, shareToken);
		const include = {
			author: authorSelect,
			guest: { select: { name: true } },
			resolvedBy: { select: { name: true } },
			resolvedByGuest: { select: { name: true } },
			category: true,
			pointers: { select: pointerSelect, orderBy: { createdAt: "asc" } },
		} as const;

		if (reader.kind === "guest") {
			requireMarkers(reader);
			const guestId = reader.guest.id;
			const markers = await prisma.marker.findMany({
				where: {
					exportId,
					OR: [{ guestId }, ...(showsSharedMarkers(reader.link) ? [{ shared: true }] : [])],
				},
				orderBy: { frame: "desc" },
				include: {
					...include,
					// Not who of the team made it
					category: { select: { id: true, name: true, color: true } },
					responses: {
						where: { visibleToGuests: true },
						select: { content: true, authorId: true, createdAt: true },
						orderBy: { createdAt: "asc" },
					},
				},
			});
			// Guests may change all of their own markers, and only read and reply to the shared ones.
			// They see the team's names, not their ids, pictures or who of them closed a marker; nor
			// the internal notes, the other guests' ids or the NLE link
			// Typed like the team's fields, so both branches return the same marker type
			const hidden = null as string | null;
			return markers.map((m) => {
				const own = m.guestId === guestId;
				return {
					...m,
					authorId: hidden,
					author: forGuests(m.author),
					guestId: own ? m.guestId : hidden,
					nleId: hidden,
					nleTimelineId: hidden,
					syncHash: hidden,
					resolvedById: hidden,
					resolvedByGuestId: hidden,
					resolvedBy: m.resolvedBy && { name: "the team" },
					responses: m.responses.map((r) => ({ ...r, authorId: hidden })),
					canUpdate: own,
					canDelete: own,
					canResolve: own,
					canRespond: true,
					canShare: false,
					canRespondToGuests: false,
					guestVisible: true,
					isOwn: own,
				};
			});
		}

		const { member, target, user } = reader;
		const allowed = await accessChecker(member);
		const markers = await prisma.marker.findMany({
			where: { exportId },
			orderBy: { frame: "desc" },
			include: {
				...include,
				guest: { select: { name: true, ...guestLinkSelect.select } },
				responses: {
					select: { content: true, authorId: true, createdAt: true },
					orderBy: { createdAt: "asc" },
				},
			},
		});

		return markers.map((m) => {
			const t = {
				projectId: target.projectId,
				timelineId: target.timelineId,
				exportId: target.exportId,
				ownerId: m.authorId,
			};
			return {
				...m,
				author: withHue(m.author),
				canUpdate: allowed("marker", "update", t),
				canDelete: allowed("marker", "delete", t),
				canResolve: allowed("marker", "resolve", t),
				// Not a Viewer: they read the conversation, they don't take part
				canRespond: allowed("marker", "respond", t),
				canShare: allowed("marker", "share", t),
				canRespondToGuests: allowed("marker", "respondToGuests", t),
				/** Guests read it: its guest, or all of them while it's shared. Replies may go to them */
				guestVisible: guestVisible(m),
				// pressing M on it selects it instead of adding a second one (`ownMarkerAt`)
				isOwn: m.authorId !== null && m.authorId === user.id,
			};
		});
	},
);

export const getMarkersbyCategory = query(v.string(), async (categoryId: string) => {
	const { member } = await authorize("category", "read", { type: "category", id: categoryId });

	return await prisma.marker.findMany({
		where: { categoryId, export: accessibleExports(member) },
		orderBy: { frame: "desc" },
		include: {
			author: authorSelect,
			category: true,
		},
	});
});

// ─── Marker: Commands ───────────────────────────────────────────────────────

const frameRateOf = (snapshot: unknown) => {
	const parsed = v.safeParse(
		frameRateSchema,
		(snapshot as { frameRate?: unknown } | null)?.frameRate,
	);
	return parsed.success ? parsed.output : null;
};
const frameRateSchema = v.object({
	fpsNumerator: v.number(),
	fpsDenominator: v.number(),
	dropFrame: v.boolean(),
});

/**
 * Pastes what was copied or cut. Copy makes new markers; cut moves the markers themselves, so they
 * keep their id, author, responses and pointers (and their NLE link within the same export).
 * Guests paste only their own markers, within their link's export.
 *
 * Two things are the user's to decide, and the call asks before it writes anything (status
 * "decide"): the frame rate, when the exports run at different ones, and what becomes of markers
 * that don't fit on the target's timeline. The client asks the user and calls again with the
 * answer (frameRate, outside); see shared/src/logic/paste.ts.
 */
export const pasteMarkers = command(
	v.object({
		sourceExportId: v.string(),
		markerIds: v.pipe(v.array(v.string()), v.minLength(1), v.maxLength(MAX_BULK)),
		targetExportId: v.string(),
		/** Frame where the earliest pasted marker lands (playhead) */
		anchorFrame: v.pipe(v.number(), v.integer(), v.minValue(0)),
		/** Members only: category for markers whose category doesn't exist in the target project */
		fallbackCategoryId: v.optional(v.string()),
		mode: v.picklist(["copy", "cut"]),
		/** The exports run at different frame rates: keep the timing in seconds, or in frames */
		frameRate: v.optional(v.picklist(["convert", "keep"])),
		/** Markers entirely past the end of the target's timeline: put them at the end, or leave them out */
		outside: v.optional(v.picklist(["fit", "skip"])),
		/** Ranges running past the end (partly on the timeline): cut them off there, or leave them out */
		partial: v.optional(v.picklist(["trim", "skip"])),
		shareToken,
	}),
	async (data) => {
		const paste = data.shareToken ? await guestPaste(data) : await memberPaste(data);
		const { actor, key, categoryOf, authorOf } = paste;
		// Markers deleted since they were copied are skipped, not an error
		if (paste.source.length === 0) error(404, "Nothing to paste");
		const deleted = new Set(data.markerIds).size - paste.source.length;

		const [sourceExport, targetExport] = await Promise.all(
			[data.sourceExportId, data.targetExportId].map((id) =>
				prisma.export.findUnique({ where: { id }, select: { timelineSnapshot: true } }),
			),
		);
		const sourceRate = frameRateOf(sourceExport?.timelineSnapshot);
		const targetRate = frameRateOf(targetExport?.timelineSnapshot);
		if (sourceRate && targetRate && !sameFrameRate(sourceRate, targetRate) && !data.frameRate) {
			return {
				status: "decide" as const,
				question: "frameRate" as const,
				count: paste.source.length,
				sourceFrameRate: sourceRate,
				targetFrameRate: targetRate,
			};
		}

		const scale = frameScale(sourceRate, targetRate, data.frameRate);
		const placed = placePasted(paste.source, data.anchorFrame, scale);
		// Exports without a snapshot (yet) have no known range: everything fits
		const parsed = v.safeParse(timelineRange, targetExport?.timelineSnapshot);
		const timeline = parsed.success ? parsed.output : null;
		// Entirely off the timeline, or ranges only partly on it: each is asked about on its own
		const outside: number[] = [];
		const partial: number[] = [];
		if (timeline) {
			placed.forEach((range, i) => {
				if (isInTimeline(range, timeline)) return;
				(isPartlyInTimeline(range, timeline) ? partial : outside).push(i);
			});
		}
		if (outside.length > 0 && !data.outside) {
			return {
				status: "decide" as const,
				question: "outside" as const,
				count: paste.source.length,
				outsideCount: outside.length,
			};
		}
		if (partial.length > 0 && !data.partial) {
			return {
				status: "decide" as const,
				question: "partial" as const,
				count: paste.source.length,
				partialCount: partial.length,
			};
		}

		const skip = new Set([
			...(data.outside === "skip" ? outside : []),
			...(data.partial === "skip" ? partial : []),
		]);
		const source = paste.source.filter((_, i) => !skip.has(i));
		// Put at the end, or cut off there: both are the range moved onto the timeline
		const rangeOf = new Map(
			paste.source.map((m, i) => [
				m.id,
				timeline && !isInTimeline(placed[i]!, timeline)
					? fitToTimeline(placed[i]!, timeline)
					: placed[i]!,
			]),
		);
		const counts = {
			deleted,
			leftOut: skip.size,
			fitted: data.outside === "fit" ? outside.length : 0,
			trimmed: data.partial === "trim" ? partial.length : 0,
		};
		// All of them left out: nothing changes, the clipboard stays
		if (source.length === 0) return { status: "done" as const, count: 0, ...counts };

		const cut = data.mode === "cut";
		await prisma.$transaction(
			(tx) =>
				recordStep(
					tx,
					actor,
					{ action: cut ? "CUT" : "PASTE", ids: cut ? source.map((m) => m.id) : [] },
					async () => {
						const created: string[] = [];
						for (const m of source) {
							const fields = {
								...rangeOf.get(m.id)!,
								categoryId: await categoryOf(tx, m),
							};
							if (cut) {
								const moved = m.exportId !== data.targetExportId;
								await tx.marker.update({
									where: { id: m.id },
									data: {
										...fields,
										...(moved && {
											exportId: data.targetExportId,
											...(await arrive(tx, m.id, data.targetExportId)),
											// The other export has other guests: they don't get it unasked
											shared: false,
										}),
									},
								});
								if (moved) {
									await leave(tx, m);
									// Its conversation stays with the team: the guests there are others
									await tx.response.updateMany({
										where: { markerId: m.id, visibleToGuests: true },
										data: { visibleToGuests: false },
									});
								}
								continue;
							}
							const marker = await tx.marker.create({
								data: {
									...fields,
									name: m.name,
									description: m.description,
									exportId: data.targetExportId,
									...authorOf,
									// A copy into the next version keeps what's already done
									resolvedAt: m.resolvedAt,
									resolvedById: m.resolvedById,
									resolvedByGuestId: m.resolvedByGuestId,
									// nleId is deliberately not copied: unique per export, it belongs to the NLE original.
									// Nor is sharing: the copy is new to the guests, the team decides again
									responses: {
										create: m.responses.map((r) => ({
											content: r.content,
											authorId: r.authorId,
											guestId: r.guestId,
											// Into another export: internal, its guests are others
											visibleToGuests: r.visibleToGuests && m.exportId === data.targetExportId,
											createdAt: r.createdAt,
										})),
									},
									pointers: { create: m.pointers },
								},
								select: { id: true },
							});
							created.push(marker.id);
						}
						if (cut && skip.size > 0) {
							// The ones left out stay cut: they can still be pasted elsewhere
							await tx.markerClipboard.updateMany({
								where: { ...ownerWhere(actor), mode: "cut" },
								data: { markerIds: [...skip].map((i) => paste.source[i]!.id) },
							});
						} else if (cut) {
							await tx.markerClipboard.deleteMany({
								where: { ...ownerWhere(actor), mode: "cut" },
							});
						}
						return created;
					},
					(created) => created,
				),
			BULK_TRANSACTION,
		);

		const guests = source.map((m) => m.guestId);
		void notifyMarkers(data.targetExportId, guests);
		const otherSide = cut && data.sourceExportId !== data.targetExportId;
		if (otherSide) void notifyMarkers(data.sourceExportId, guests);
		await Promise.all([
			getMarkers(key(data.targetExportId)).refresh(),
			...(otherSide ? [getMarkers(key(data.sourceExportId)).refresh()] : []),
			...(cut ? [getMarkerClipboard(data.shareToken ?? "").refresh()] : []),
		]);

		return { status: "done" as const, count: source.length, ...counts };
	},
);

type PasteInput = {
	sourceExportId: string;
	markerIds: string[];
	targetExportId: string;
	fallbackCategoryId?: string;
	mode: "copy" | "cut";
	shareToken?: string;
};

const pasteSourceInclude = {
	responses: {
		select: {
			content: true,
			authorId: true,
			guestId: true,
			visibleToGuests: true,
			createdAt: true,
		},
	},
	category: { select: { name: true, projectId: true } },
	pointers: {
		select: { kind: true, x: true, y: true, width: true, height: true, color: true },
		orderBy: { createdAt: "asc" },
	},
} as const;

async function memberPaste(data: PasteInput) {
	// Read the source, write the target
	await authorize("export", "read", { type: "export", id: data.sourceExportId });
	const { user, target } = await authorize("marker", "create", {
		type: "export",
		id: data.targetExportId,
	});
	if (!data.fallbackCategoryId) error(400, "Fallback category required");
	await assertCategoriesInProject([data.fallbackCategoryId], target.projectId);

	// The content always comes from the database, never from the client
	const source = await prisma.marker.findMany({
		where: { id: { in: data.markerIds }, exportId: data.sourceExportId },
		include: pasteSourceInclude,
	});

	// A cut moves the originals away, so it needs the right to delete them (reviewers: own only)
	if (data.mode === "cut" && source.length > 0) {
		await authorizeMarkers(
			"delete",
			data.sourceExportId,
			source.map((m) => m.id),
		);
	}

	// Same project: same category; another project: same name there, else the fallback
	const mapped = await mapCategories(source, target.projectId!, data.fallbackCategoryId);
	return {
		source,
		actor: { userId: user.id } satisfies Actor,
		key: (exportId: string) => markersKey(exportId),
		categoryOf: async (_tx: Tx, m: (typeof source)[number]) => mapped(m),
		// copy = new marker → whoever pastes; cut keeps the author (a guest too)
		authorOf: { authorId: user.id, guestId: null },
	};
}

async function guestPaste(data: PasteInput) {
	const token = data.shareToken!;
	// Their link's export only, both ways
	const reader = await readExport(data.targetExportId, token);
	if (reader.kind !== "guest" || data.sourceExportId !== data.targetExportId) {
		error(404, "Not found");
	}
	requireMarkers(reader);
	const source = await prisma.marker.findMany({
		where: { id: { in: data.markerIds }, exportId: data.sourceExportId, guestId: reader.guest.id },
		// A guest's copy starts without the conversation: it may hold the team's internal notes
		include: { ...pasteSourceInclude, responses: { select: { id: true }, take: 0 } },
	});
	const projectId = reader.link.export.timeline.projectId;
	return {
		source: source.map((m) => ({ ...m, responses: [] })),
		actor: { guestId: reader.guest.id } satisfies Actor,
		key: (exportId: string) => markersKey(exportId, token),
		categoryOf: (tx: Tx) => shareLinkCategory(tx, reader.link, projectId),
		authorOf: { authorId: null, guestId: reader.guest.id },
	};
}

export const createMarker = command(
	v.object({
		name: v.string(),
		description: v.string(),
		frame: v.pipe(v.number(), v.integer(), v.minValue(0)),
		duration: v.optional(duration, 0),
		exportId: v.string(),
		/** Members only; guests get the link's category */
		categoryId: v.optional(v.string()),
		shareToken,
	}),
	async (data) => {
		// ─── Guest: the link's category, the guest as author ───
		if (data.shareToken) {
			const reader = await readExport(data.exportId, data.shareToken);
			if (reader.kind !== "guest") error(404, "Not found");
			requireMarkers(reader);
			await assertRangesInTimeline(data.exportId, [{ frame: data.frame, duration: data.duration }]);

			const marker = await prisma.$transaction(async (tx) =>
				recordStep(
					tx,
					{ guestId: reader.guest.id },
					{ action: "CREATE", ids: [] },
					async () =>
						tx.marker.create({
							data: {
								name: data.name,
								description: data.description,
								frame: data.frame,
								duration: data.duration,
								exportId: data.exportId,
								categoryId: await shareLinkCategory(
									tx,
									reader.link,
									reader.link.export.timeline.projectId,
								),
								guestId: reader.guest.id,
							},
						}),
					(m) => [m.id],
				),
			);
			void notifyMarkers(data.exportId, [reader.guest.id]);
			await getMarkers(markersKey(data.exportId, data.shareToken)).refresh();
			return marker;
		}

		// ─── Member ───
		if (!data.categoryId) error(400, "Category required");
		// Creating checks the parent, the export
		const { user, target } = await authorize("marker", "create", {
			type: "export",
			id: data.exportId,
		});
		await assertCategoriesInProject([data.categoryId], target.projectId);
		await assertRangesInTimeline(data.exportId, [{ frame: data.frame, duration: data.duration }]);

		const marker = await prisma.$transaction((tx) =>
			recordStep(
				tx,
				{ userId: user.id },
				{ action: "CREATE", ids: [] },
				() =>
					tx.marker.create({
						data: {
							name: data.name,
							description: data.description,
							frame: data.frame,
							duration: data.duration,
							exportId: data.exportId,
							categoryId: data.categoryId!,
							authorId: user.id,
						},
					}),
				(m) => [m.id],
			),
		);
		void notifyMarkers(data.exportId);
		await getMarkers(data.exportId).refresh();
		return marker;
	},
);

/** Typing a title or description: one step per marker while the edits follow each other */
const textOnly = (
	before: { frame: number; duration: number; categoryId: string },
	next: { frame: number; duration?: number; categoryId?: string },
) =>
	before.frame === next.frame &&
	(next.duration === undefined || next.duration === before.duration) &&
	(next.categoryId === undefined || next.categoryId === before.categoryId);

export const updateMarker = command(
	v.object({
		id: v.string(),
		name: v.string(),
		description: v.string(),
		frame: v.pipe(v.number(), v.integer(), v.minValue(0)),
		/** Left out: the marker keeps its duration, e.g. when it's only moved */
		duration: v.optional(duration),
		/** Ignored for guests: their markers stay in the guest category */
		categoryId: v.string(),
		shareToken,
	}),
	async (data) => {
		// ─── Guest: only own markers, category stays ───
		if (data.shareToken) {
			const { exportId, duration, reader } = await guestMarker(data.id, data.shareToken);
			const before = await prisma.marker.findUniqueOrThrow({
				where: { id: data.id },
				select: { frame: true, duration: true, categoryId: true },
			});
			if (rangeChanged(before, data)) {
				await assertRangesInTimeline(exportId, [
					{ frame: data.frame, duration: data.duration ?? duration },
				]);
			}
			const marker = await prisma.$transaction((tx) =>
				recordStep(
					tx,
					{ guestId: reader.guest.id },
					{
						action: "UPDATE",
						ids: [data.id],
						coalesceKey: textOnly(before, { ...data, categoryId: undefined })
							? `text:${data.id}`
							: undefined,
					},
					() =>
						tx.marker.update({
							where: { id: data.id },
							data: {
								name: data.name,
								description: data.description,
								frame: data.frame,
								duration: data.duration,
							},
						}),
				),
			);
			void notifyMarkers(exportId, [marker.guestId]);
			await getMarkers(markersKey(exportId, data.shareToken)).refresh();
			return marker;
		}

		// ─── Member ───
		const { user, target } = await authorize("marker", "update", { type: "marker", id: data.id });
		await assertCategoriesInProject([data.categoryId], target.projectId);
		const before = await prisma.marker.findUniqueOrThrow({
			where: { id: data.id },
			select: { exportId: true, frame: true, duration: true, categoryId: true },
		});
		if (rangeChanged(before, data)) {
			await assertRangesInTimeline(before.exportId, [
				{ frame: data.frame, duration: data.duration ?? before.duration },
			]);
		}

		const marker = await prisma.$transaction((tx) =>
			recordStep(
				tx,
				{ userId: user.id },
				{
					action: "UPDATE",
					ids: [data.id],
					coalesceKey: textOnly(before, data) ? `text:${data.id}` : undefined,
				},
				() =>
					tx.marker.update({
						where: { id: data.id },
						data: {
							name: data.name,
							description: data.description,
							frame: data.frame,
							duration: data.duration,
							categoryId: data.categoryId,
						},
					}),
			),
		);
		void notifyMarkers(marker.exportId, [marker.guestId]);
		await getMarkers(marker.exportId).refresh();
		return marker;
	},
);

/**
 * Changes many markers of an export at once: the batch panel. Every field is optional; one step
 * in the history for all of them.
 */
export const updateMarkers = command(
	v.object({
		exportId: v.string(),
		ids: v.pipe(v.array(v.string()), v.minLength(1), v.maxLength(MAX_BULK)),
		/** Moves them into this category */
		categoryId: v.optional(v.string()),
		/** Moves them by this many frames, back when negative */
		shift: v.optional(v.pipe(v.number(), v.integer())),
	}),
	async (data) => {
		const { user, target } = await authorizeMarkers("update", data.exportId, data.ids);
		if (data.categoryId) await assertCategoriesInProject([data.categoryId], target.projectId);

		const markers = await prisma.marker.findMany({
			where: { id: { in: data.ids }, exportId: data.exportId },
			select: { id: true, frame: true, duration: true, guestId: true },
		});
		const next = markers.map((m) => ({
			id: m.id,
			frame: m.frame + (data.shift ?? 0),
			duration: m.duration,
		}));
		if (next.some((m) => m.frame < 0)) error(400, "Marker before the start of the timeline");
		// Only moving is checked, see rangeChanged
		if (data.shift) await assertRangesInTimeline(data.exportId, next);

		await prisma.$transaction(
			(tx) =>
				recordStep(
					tx,
					{ userId: user.id },
					{ action: "BATCH_UPDATE", ids: markers.map((m) => m.id) },
					async () => {
						if (data.categoryId) {
							await tx.marker.updateMany({
								where: { id: { in: markers.map((m) => m.id) } },
								data: { categoryId: data.categoryId },
							});
						}
						if (data.shift) {
							for (const m of next) {
								await tx.marker.update({ where: { id: m.id }, data: { frame: m.frame } });
							}
						}
					},
				),
			BULK_TRANSACTION,
		);

		void notifyMarkers(
			data.exportId,
			markers.map((m) => m.guestId),
		);
		await Promise.all([
			getMarkers(data.exportId).refresh(),
			...(data.categoryId ? [getCategoryUsage(data.categoryId).refresh()] : []),
		]);
		return { count: markers.length };
	},
);

/**
 * Closes markers as done, or opens them again. Markers already in that state are left alone, so
 * they keep who closed them and when. Guests close only their own markers.
 */
export const setMarkersResolved = command(
	v.object({
		exportId: v.string(),
		ids: v.pipe(v.array(v.string()), v.minLength(1), v.maxLength(MAX_BULK)),
		resolved: v.boolean(),
		shareToken,
	}),
	async (data) => {
		let actor: Actor;
		let guestIds: (string | null)[];
		if (data.shareToken) {
			const reader = await readExport(data.exportId, data.shareToken);
			if (reader.kind !== "guest") error(404, "Not found");
			requireMarkers(reader);
			const own = await prisma.marker.count({
				where: { id: { in: data.ids }, exportId: data.exportId, guestId: reader.guest.id },
			});
			// Someone else's marker looks like it doesn't exist, as everywhere for guests
			if (own !== new Set(data.ids).size) error(404, "Not found");
			actor = { guestId: reader.guest.id };
			guestIds = [reader.guest.id];
		} else {
			const { user, markers } = await authorizeMarkers("resolve", data.exportId, data.ids);
			actor = { userId: user.id };
			guestIds = markers.map((m) => m.guestId);
		}

		// Only the ones not in that state yet; read and changed in one transaction, so two people
		// closing the same marker at once don't overwrite who closed it first
		const unchanged = { resolvedAt: data.resolved ? null : { not: null } };
		const count = await prisma.$transaction(async (tx) => {
			const changing = await tx.marker.findMany({
				where: { id: { in: data.ids }, exportId: data.exportId, ...unchanged },
				select: { id: true },
			});
			const ids = changing.map((m) => m.id);
			if (ids.length === 0) return 0;
			const { count } = await recordStep(
				tx,
				actor,
				{ action: data.resolved ? "RESOLVE" : "REOPEN", ids },
				() =>
					tx.marker.updateMany({
						where: { id: { in: ids }, ...unchanged },
						data: data.resolved
							? {
									resolvedAt: new Date(),
									resolvedById: actor.userId ?? null,
									resolvedByGuestId: actor.guestId ?? null,
								}
							: { resolvedAt: null, resolvedById: null, resolvedByGuestId: null },
					}),
			);
			return count;
		}, BULK_TRANSACTION);
		if (count > 0) void notifyMarkers(data.exportId, guestIds);
		await getMarkers(markersKey(data.exportId, data.shareToken)).refresh();
		return { count };
	},
);

/**
 * Shows markers to the guests of the export's share links, or stops it. Team only; guests always
 * see their own markers anyway. Markers already in that state are left alone.
 */
export const setMarkersShared = command(
	v.object({
		exportId: v.string(),
		ids: v.pipe(v.array(v.string()), v.minLength(1), v.maxLength(MAX_BULK)),
		shared: v.boolean(),
	}),
	async (data) => {
		const { user, markers } = await authorizeMarkers("share", data.exportId, data.ids);
		const count = await prisma.$transaction(async (tx) => {
			const changing = await tx.marker.findMany({
				where: { id: { in: data.ids }, exportId: data.exportId, shared: !data.shared },
				select: { id: true },
			});
			const ids = changing.map((m) => m.id);
			if (ids.length === 0) return 0;
			const { count } = await recordStep(
				tx,
				{ userId: user.id },
				{ action: data.shared ? "SHARE" : "UNSHARE", ids },
				() =>
					tx.marker.updateMany({
						where: { id: { in: ids }, shared: !data.shared },
						data: { shared: data.shared },
					}),
			);
			return count;
		}, BULK_TRANSACTION);
		if (count > 0) {
			void notifyMarkers(
				data.exportId,
				markers.map((m) => m.guestId),
			);
		}
		await getMarkers(data.exportId).refresh();
		return { count };
	},
);

// Deleted markers are remembered, so the NLE plugins don't push them back (see marker-sets.ts)
async function deleteRecorded(actor: Actor, where: Prisma.MarkerWhereInput) {
	const ids = (await prisma.marker.findMany({ where, select: { id: true } })).map((m) => m.id);
	if (ids.length === 0) return [];
	return prisma.$transaction(
		(tx) =>
			recordStep(tx, actor, { action: "DELETE", ids }, () =>
				deleteMarkersRecorded(tx, { ...where, id: { in: ids } }),
			),
		BULK_TRANSACTION,
	);
}

export const deleteMarker = command(
	v.union([v.string(), v.object({ id: v.string(), shareToken: v.string() })]),
	async (arg) => {
		// ─── Guest ───
		if (typeof arg !== "string") {
			const { exportId, reader } = await guestMarker(arg.id, arg.shareToken);
			const [marker] = await deleteRecorded({ guestId: reader.guest.id }, { id: arg.id });
			if (!marker) error(404, "Marker not found");
			void notifyMarkers(exportId, [marker.guestId]);
			await getMarkers(markersKey(exportId, arg.shareToken)).refresh();
			return marker;
		}

		// ─── Member ───
		const id = arg;
		const { user } = await authorize("marker", "delete", { type: "marker", id });

		const [marker] = await deleteRecorded({ userId: user.id }, { id });
		if (!marker) error(404, "Marker not found");
		void notifyMarkers(marker.exportId, [marker.guestId]);

		await Promise.all([
			getMarkers(marker.exportId).refresh(),
			getCategoryUsage(marker.categoryId).refresh(),
		]);

		return marker;
	},
);

export const deleteMarkers = command(
	v.object({
		exportId: v.string(),
		ids: v.pipe(v.array(v.string()), v.maxLength(MAX_BULK)),
		shareToken,
	}),
	async (data) => {
		// ─── Guest: only own markers; anyone else's ids in the list are skipped ───
		if (data.shareToken) {
			const reader = await readExport(data.exportId, data.shareToken);
			if (reader.kind !== "guest") error(404, "Not found");
			requireMarkers(reader);
			const markers = await deleteRecorded(
				{ guestId: reader.guest.id },
				{ id: { in: data.ids }, exportId: data.exportId, guestId: reader.guest.id },
			);
			void notifyMarkers(data.exportId, [reader.guest.id]);
			await getMarkers(markersKey(data.exportId, data.shareToken)).refresh();
			return { count: markers.length };
		}

		// ─── Member ───
		const { user, markers } = await authorizeMarkers("delete", data.exportId, data.ids);

		const deleted = await deleteRecorded(
			{ userId: user.id },
			{ id: { in: markers.map((m) => m.id) }, exportId: data.exportId },
		);
		void notifyMarkers(
			data.exportId,
			markers.map((m) => m.guestId),
		);

		const categoryIds = new Set(markers.map((m) => m.categoryId));
		await Promise.all([
			getMarkers(data.exportId).refresh(),
			...[...categoryIds].map((categoryId) => getCategoryUsage(categoryId).refresh()),
		]);

		return { count: deleted.length };
	},
);

// ─── Undo / redo ────────────────────────────────────────────────────────────

/** Whose history and clipboard a call works with: the guest's with a share token */
async function actorFor(shareToken: string | undefined): Promise<Actor> {
	if (shareToken) {
		const session = await requireShareGuest(shareToken, getRequestEvent().cookies);
		requireMarkers({ kind: "guest", ...session });
		return { guestId: session.guest.id };
	}
	const { user } = getRequestEvent().locals;
	if (!user) error(401, "Not signed in");
	return { userId: user.id };
}

const historyInput = v.object({
	shareToken,
	/** Go ahead although markers were changed since */
	force: v.optional(v.boolean()),
});

async function stepInHistory(direction: "undo" | "redo", data: v.InferOutput<typeof historyInput>) {
	const actor = await actorFor(data.shareToken);
	const result = await moveInHistory(direction, actor, data);
	if (result.status !== "done") return result;
	for (const exportId of result.exportIds) void notifyMarkers(exportId, [actor.guestId]);
	const [exports] = await Promise.all([
		prisma.export.findMany({
			where: { id: { in: result.exportIds } },
			select: { id: true, name: true, timeline: { select: { id: true, projectId: true } } },
		}),
		...result.exportIds.map((exportId) =>
			getMarkers(markersKey(exportId, data.shareToken)).refresh(),
		),
	]);
	return {
		status: result.status,
		label: result.label,
		// For "Undid: … on <export>" when the step wasn't on the open one; guests have only one
		exports: exports.map((e) => ({
			id: e.id,
			name: e.name,
			href: actor.userId
				? `/projects/${e.timeline.projectId}/timelines/${e.timeline.id}/exports/${e.id}`
				: null,
		})),
	};
}

/** ⌘Z: takes back the newest step of the user's (or guest's) history, on whichever export */
export const undoMarkers = command(historyInput, (data) => stepInHistory("undo", data));

/** ⌘⇧Z: does the last undone step again */
export const redoMarkers = command(historyInput, (data) => stepInHistory("redo", data));

// ─── Clipboard: ⌘C / ⌘X, in every window and device of the user ──────────────

/** "" for the team, else the share token; null when nothing is copied */
export const getMarkerClipboard = query(v.string(), async (token) => {
	// Nothing to paste rather than an error: the panel asks on every focus, also before a guest
	// entered their name
	const actor = await actorFor(token || undefined).catch(() => null);
	if (!actor) return null;
	const clipboard = await prisma.markerClipboard.findUnique({
		where: actor.userId ? { userId: actor.userId } : { guestId: actor.guestId },
		select: { sourceExportId: true, markerIds: true, mode: true },
	});
	if (!clipboard) return null;
	return { ...clipboard, mode: clipboard.mode === "cut" ? ("cut" as const) : ("copy" as const) };
});

export const setMarkerClipboard = command(
	v.object({
		sourceExportId: v.string(),
		markerIds: v.pipe(v.array(v.string()), v.minLength(1), v.maxLength(MAX_BULK)),
		mode: v.picklist(["copy", "cut"]),
		shareToken,
	}),
	async (data) => {
		const actor = await actorFor(data.shareToken);
		requireMarkers(await readExport(data.sourceExportId, data.shareToken));
		const fields = {
			sourceExportId: data.sourceExportId,
			markerIds: [...new Set(data.markerIds)],
			mode: data.mode,
		};
		const owner = ownerWhere(actor);
		await prisma.markerClipboard.upsert({
			where: actor.userId ? { userId: actor.userId } : { guestId: actor.guestId },
			create: { ...owner, ...fields },
			update: fields,
		});
		await getMarkerClipboard(data.shareToken ?? "").refresh();
	},
);

export const clearMarkerClipboard = command(v.object({ shareToken }), async (data) => {
	const actor = await actorFor(data.shareToken);
	await prisma.markerClipboard.deleteMany({ where: ownerWhere(actor) });
	await getMarkerClipboard(data.shareToken ?? "").refresh();
});

export const changeDescription = command(
	v.object({
		id: v.string(),
		description: v.string(),
	}),
	async (data) => {
		await authorize("marker", "update", { type: "marker", id: data.id });

		const marker = await prisma.marker.update({
			where: { id: data.id },
			data: { description: data.description, ...markerChanged() },
		});
		void notifyMarkers(marker.exportId, [marker.guestId]);
		return marker;
	},
);

// ─── Responses ──────────────────────────────────────────────────────────────

// ─── Pointers: arrows and boxes on the picture, part of their marker ─────────

/**
 * Pointers belong to their marker: whoever may update the marker may add, change and remove them.
 * Returns the getMarkers key to refresh.
 */
async function authorizePointers(markerId: string, shareToken: string | undefined) {
	if (shareToken) {
		const { exportId } = await guestMarker(markerId, shareToken);
		return markersKey(exportId, shareToken);
	}
	await authorize("marker", "update", { type: "marker", id: markerId });
	const { exportId } = await prisma.marker.findUniqueOrThrow({
		where: { id: markerId },
		select: { exportId: true },
	});
	return markersKey(exportId);
}

/** Pointers are part of their marker: changing them updates it */
const pointerChanged = (markerId: string) =>
	prisma.marker.updateMany({ where: { id: markerId }, data: markerChanged() });

/** A pointer's marker, checked like the marker itself; an unknown pointer is a 404 */
async function authorizePointer(id: string, shareToken: string | undefined) {
	const pointer = await prisma.markerPointer.findUnique({
		where: { id },
		select: { markerId: true, kind: true },
	});
	if (!pointer) error(404, "Not found");
	return { pointer, key: await authorizePointers(pointer.markerId, shareToken) };
}

export const createPointer = command(
	v.object({
		markerId: v.string(),
		geometry: pointerGeometrySchema,
		color: v.optional(pointerColorSchema, DEFAULT_POINTER_COLOR),
		shareToken,
	}),
	async (data) => {
		const key = await authorizePointers(data.markerId, data.shareToken);
		const count = await prisma.markerPointer.count({ where: { markerId: data.markerId } });
		if (count >= MAX_POINTERS_PER_MARKER) {
			error(400, `A marker has at most ${MAX_POINTERS_PER_MARKER} pointers`);
		}
		const { kind, x, y } = data.geometry;
		const [pointer] = await prisma.$transaction([
			prisma.markerPointer.create({
				data: {
					markerId: data.markerId,
					kind,
					x,
					y,
					...(data.geometry.kind === "RECT"
						? { width: data.geometry.width, height: data.geometry.height }
						: {}),
					color: data.color,
				},
				select: pointerSelect,
			}),
			pointerChanged(data.markerId),
		]);
		await getMarkers(key).refresh();
		return pointer;
	},
);

export const updatePointer = command(
	v.object({
		id: v.string(),
		/** Moved or resized; the kind stays (an arrow can't become a box) */
		geometry: v.optional(pointerGeometrySchema),
		color: v.optional(pointerColorSchema),
		shareToken,
	}),
	async (data) => {
		const { pointer, key } = await authorizePointer(data.id, data.shareToken);
		const geometry = data.geometry;
		if (geometry && geometry.kind !== pointer.kind) error(400, "A pointer keeps its kind");
		const [updated] = await prisma.$transaction([
			prisma.markerPointer.update({
				where: { id: data.id },
				data: {
					...(geometry
						? {
								x: geometry.x,
								y: geometry.y,
								...(geometry.kind === "RECT"
									? { width: geometry.width, height: geometry.height }
									: {}),
							}
						: {}),
					...(data.color ? { color: data.color } : {}),
				},
				select: pointerSelect,
			}),
			pointerChanged(pointer.markerId),
		]);
		await getMarkers(key).refresh();
		return updated;
	},
);

export const deletePointer = command(v.object({ id: v.string(), shareToken }), async (data) => {
	const { pointer, key } = await authorizePointer(data.id, data.shareToken);
	await prisma.$transaction([
		prisma.markerPointer.delete({ where: { id: data.id } }),
		pointerChanged(pointer.markerId),
	]);
	await getMarkers(key).refresh();
});

export const getResponses = query(
	v.union([v.string(), v.object({ markerId: v.string(), shareToken: v.string() })]),
	async (key) => {
		const { markerId, shareToken } = typeof key === "string" ? { markerId: key } : key;
		const include = { author: authorSelect, guest: { select: { name: true } } } as const;
		const orderBy = { createdAt: "asc" } as const;

		// ─── Guest: what's shown to guests, by name only (as in getMarkers) ───
		if (shareToken) {
			const { reader } = await guestVisibleMarker(markerId, shareToken);
			const responses = await prisma.response.findMany({
				where: { markerId, visibleToGuests: true },
				orderBy,
				include,
			});
			const hidden = null as string | null;
			return responses.map((r) => ({
				...r,
				authorId: hidden,
				author: forGuests(r.author),
				guestId: hidden,
				canDelete: r.guestId === reader.guest.id,
			}));
		}

		const { user } = await authorize("marker", "read", { type: "marker", id: markerId });
		const responses = await prisma.response.findMany({ where: { markerId }, orderBy, include });
		// Everyone deletes only what they wrote themselves
		return responses.map((r) => ({
			...r,
			author: withHue(r.author),
			canDelete: r.authorId === user.id,
		}));
	},
);

/** A reply means there's more to do: the closed marker opens again. Without its own undo step */
const reopenData = { resolvedAt: null, resolvedById: null, resolvedByGuestId: null };

export const createResponse = command(
	v.object({
		markerId: v.string(),
		content: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(RESPONSE_MAX_LENGTH)),
		/**
		 * Members: shown to the guests who see the marker, else an internal note. Only where they see
		 * it now; guests' responses are always shown.
		 */
		visibleToGuests: v.optional(v.boolean(), false),
		shareToken,
	}),
	async (data) => {
		// ─── Guest: on their own markers and the shared ones, always visible ───
		if (data.shareToken) {
			const { reader, marker, own } = await guestVisibleMarker(data.markerId, data.shareToken);
			const guestId = reader.guest.id;
			const written = await prisma.response.count({ where: { guestId } });
			if (written >= MAX_GUEST_RESPONSES) error(429, "Too many responses from this visitor");

			const { response, reopened } = await prisma.$transaction(async (tx) => {
				const response = await tx.response.create({
					data: { markerId: data.markerId, content: data.content, guestId, visibleToGuests: true },
				});
				// As for the team (below): not when they closed it themselves. On their own markers an
				// undo step like any of their changes; the shared ones aren't theirs to undo
				const { resolvedAt, resolvedByGuestId } = await tx.marker.findUniqueOrThrow({
					where: { id: data.markerId },
					select: { resolvedAt: true, resolvedByGuestId: true },
				});
				const reopen = !!resolvedAt && resolvedByGuestId !== guestId;
				if (reopen && own) {
					await recordStep(tx, { guestId }, { action: "REOPEN", ids: [data.markerId] }, () =>
						tx.marker.update({ where: { id: data.markerId }, data: reopenData }),
					);
				} else if (reopen) {
					await tx.marker.update({
						where: { id: data.markerId },
						data: { ...reopenData, ...markerChanged() },
					});
				}
				return { response, reopened: reopen };
			});
			void notifyResponses(marker.exportId, data.markerId, marker);
			if (reopened) void notifyMarkers(marker.exportId, [marker.guestId]);
			await Promise.all([
				getResponses(responsesKey(data.markerId, data.shareToken)).refresh(),
				getMarkers(markersKey(marker.exportId, data.shareToken)).refresh(),
			]);
			return response;
		}

		// ─── Member ───
		const { user, member, target } = await authorize("marker", "respond", {
			type: "marker",
			id: data.markerId,
		});
		const allowed = await accessChecker(member);
		const rights = (action: "resolve" | "respondToGuests", ownerId: string | null) =>
			allowed("marker", action, {
				projectId: target.projectId,
				timelineId: target.timelineId,
				exportId: target.exportId,
				ownerId,
			});

		const { response, marker, reopened } = await prisma.$transaction(async (tx) => {
			const marker = await tx.marker.findUniqueOrThrow({
				where: { id: data.markerId },
				select: {
					exportId: true,
					guestId: true,
					guest: guestLinkSelect,
					shared: true,
					authorId: true,
					resolvedAt: true,
					resolvedById: true,
				},
			});
			// Shown to guests only where they see the marker now: unshared meanwhile, it's a note
			const visible = data.visibleToGuests && guestVisible(marker);
			if (visible && !rights("respondToGuests", marker.authorId)) {
				error(403, "You can only write internal notes");
			}
			const response = await tx.response.create({
				data: {
					markerId: data.markerId,
					content: data.content,
					authorId: user.id,
					visibleToGuests: visible,
				},
			});
			// A reply means there's more to do: a closed marker opens again. Not when the one who
			// closed it adds a note ("fixed in v3"), and only for those who may reopen it. After the
			// response is in, so undoing the reopen keeps the response
			const reopen =
				!!marker.resolvedAt &&
				marker.resolvedById !== user.id &&
				rights("resolve", marker.authorId);
			if (reopen) {
				await recordStep(tx, { userId: user.id }, { action: "REOPEN", ids: [data.markerId] }, () =>
					tx.marker.update({ where: { id: data.markerId }, data: reopenData }),
				);
			}
			return { response, marker, reopened: reopen };
		});
		void notifyResponses(
			marker.exportId,
			data.markerId,
			response.visibleToGuests ? marker : undefined,
		);
		if (reopened) void notifyMarkers(marker.exportId, [marker.guestId]);
		await Promise.all([
			getResponses(data.markerId).refresh(),
			getMarkers(marker.exportId).refresh(),
		]);
		return response;
	},
);

/**
 * Takes back a response its author wrote: a reply that went to the guests by mistake, too. Only
 * one's own, as a member or a guest; there is no undo, the UI asks first. A marker it reopened
 * stays open.
 */
export const deleteResponse = command(v.object({ id: v.string(), shareToken }), async (data) => {
	const response = await prisma.response.findUnique({
		where: { id: data.id },
		select: { markerId: true, authorId: true, guestId: true, visibleToGuests: true },
	});
	if (!response) error(404, "Not found");

	let exportId: string;
	let guests: { guestId: string | null; shared: boolean } | undefined;
	if (data.shareToken) {
		// A response on a marker the guest no longer sees, or someone else's, looks like none
		const { reader, marker } = await guestVisibleMarker(response.markerId, data.shareToken);
		if (response.guestId !== reader.guest.id) error(404, "Not found");
		exportId = marker.exportId;
		guests = marker;
	} else {
		// Reading the marker is enough: what someone wrote they may take back, also after their
		// access was lowered to Viewer (getResponses' canDelete says the same)
		const { user } = await authorize("marker", "read", {
			type: "marker",
			id: response.markerId,
		});
		if (response.authorId !== user.id) error(403, "You can only delete your own responses");
		const marker = await prisma.marker.findUniqueOrThrow({
			where: { id: response.markerId },
			select: { exportId: true, guestId: true, shared: true },
		});
		exportId = marker.exportId;
		if (response.visibleToGuests) guests = marker;
	}

	await prisma.response.delete({ where: { id: data.id } });
	void notifyResponses(exportId, response.markerId, guests);
	await Promise.all([
		getResponses(responsesKey(response.markerId, data.shareToken)).refresh(),
		getMarkers(markersKey(exportId, data.shareToken)).refresh(),
	]);
});

// ─── Categories ─────────────────────────────────────────────────────────────

export const getCategories = query(v.string(), async (projectId: string) => {
	const { member } = await authorize("project", "read", { type: "project", id: projectId });
	const allowed = await accessChecker(member);
	const categories = await prisma.category.findMany({
		where: { projectId },
		orderBy: { name: "asc" },
		include: {
			_count: { select: { markers: true, shareLinks: { where: activeShareLink() } } },
		},
	});

	return categories.map(({ _count, ...c }) => {
		const t = { projectId, ownerId: c.createdById, loose: true };
		return {
			...c,
			canUpdate: allowed("category", "update", t),
			canDelete: allowed("category", "delete", t),
			/** No markers in the whole project, and no working share link puts its guests' markers here */
			unused: _count.markers === 0 && _count.shareLinks === 0,
		};
	});
});

/** Share links that still work: their guests' next markers go to the link's category */
const activeShareLink = () => ({
	revokedAt: null,
	OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
});

/** Deletes every category of the project without markers that the user may delete. */
export const deleteUnusedCategories = command(
	v.object({ projectId: v.string() }),
	async ({ projectId }) => {
		const { user, member } = await authorize("project", "read", { type: "project", id: projectId });
		const allowed = await accessChecker(member);
		const t = { projectId, loose: true };
		const mayDeleteForeign = allowed("category", "delete", t);
		if (!mayDeleteForeign && !allowed("category", "delete", { ...t, ownerId: user.id })) {
			error(403, "Not allowed to delete categories");
		}

		try {
			const { count } = await prisma.category.deleteMany({
				where: {
					projectId,
					markers: { none: {} },
					shareLinks: { none: activeShareLink() },
					...(!mayDeleteForeign && { createdById: user.id }),
				},
			});
			if (count > 0) {
				await touchProject(prisma, projectId);
				void notifyCategories(projectId);
			}
			await getCategories(projectId).refresh();
			return { count };
		} catch (e) {
			// A marker was added to one of them meanwhile
			if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2003") {
				error(409, "Categories changed in the meantime. Please try again.");
			}
			throw e;
		}
	},
);

export const createCategory = command(
	v.object({
		name: v.string(),
		color: v.string(),
		projectId: v.string(),
	}),

	async (data) => {
		const { user } = await authorize("category", "create", {
			type: "project",
			id: data.projectId,
		});
		assertCategoryName(data.name);

		const category = await prisma.category
			.create({
				data: {
					name: data.name,
					color: data.color,
					projectId: data.projectId,
					createdById: user.id,
				},
			})
			.catch(conflictOnDuplicate(data.name));
		void notifyCategories(data.projectId);
		await getCategories(data.projectId).refresh();
		return category;
	},
);

/**
 * Replaces `isCategoryUsed`. Intentionally counts across the entire project (including exports without access);
 * only numbers are returned, not content.
 *
 * - `total`: all markers in the category
 * - `foreign`: markers from other users (including markers from deleted users, `authorId = NULL`)
 * - `canMoveForeign`: is the current user allowed to move other users’ markers (Member+)?
 */
export const getCategoryUsage = query(v.string(), async (categoryId: string) => {
	const { user, member, grant } = await authorize("category", "read", {
		type: "category",
		id: categoryId,
	});

	const [total, foreign] = await Promise.all([
		prisma.marker.count({ where: { categoryId } }),

		prisma.marker.count({
			where: { categoryId, OR: [{ authorId: { not: user.id } }, { authorId: null }] },
		}),
	]);

	const canMoveForeign = can(member.role, "category", "delete", {
		grant,
		isOwn: false,
	});

	return { total, foreign, canMoveForeign };
});

export const changeCategoryColor = command(
	v.object({
		id: v.string(),
		color: v.string(),
	}),
	async (data) => {
		await authorize("category", "update", { type: "category", id: data.id });

		const category = await prisma.category.update({
			where: { id: data.id },
			data: { color: data.color },
		});
		void notifyCategories(category.projectId);
		await getCategories(category.projectId).refresh();
		return category;
	},
);

export const deleteCategory = command(
	v.object({
		id: v.string(),

		mergeIntoId: v.optional(v.string()),

		exportId: v.optional(v.string()),
	}),
	async ({ id, mergeIntoId, exportId }) => {
		// 404 (instead of { reason: “NOT_FOUND” }), so that no one can scan for category IDs from other organizations
		const { user, member, target, grant } = await authorize("category", "delete", {
			type: "category",
			id,
		});

		if (mergeIntoId === id) error(400, "Same category");
		if (mergeIntoId) await assertCategoriesInProject([mergeIntoId], target.projectId);

		const mayMoveForeignMarkers = can(member.role, "category", "delete", {
			grant,
			isOwn: false,
		});

		let result;
		try {
			result = await prisma.$transaction(async (tx) => {
				const total = await tx.marker.count({ where: { categoryId: id } });

				if (total > 0) {
					if (!mayMoveForeignMarkers) {
						const foreign = await tx.marker.count({
							where: {
								categoryId: id,
								OR: [{ authorId: { not: user.id } }, { authorId: null }],
							},
						});
						if (foreign > 0) return { success: false, reason: "HAS_FOREIGN_MARKERS" } as const;
					}

					if (!mergeIntoId) return { success: false, reason: "CATEGORY_IN_USE" } as const;

					await tx.marker.updateMany({
						where: { categoryId: id },
						data: { categoryId: mergeIntoId, ...markerChanged() },
					});
				}

				await tx.category.delete({ where: { id } });
				// leaves no row behind for the activity query, see lib/server/activity.ts
				await touchProject(tx, target.projectId!);
				return { success: true } as const;
			});
		} catch (e) {
			// Race: a marker was added between the count and the delete
			if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2003") {
				return { success: false, reason: "CATEGORY_IN_USE" } as const;
			}
			throw e;
		}
		if (!result.success) return result;
		// A merge moves markers of every export in the project; clients reload them on this event too
		void notifyCategories(target.projectId!);

		// Not getCategoryUsage of the deleted category: it would throw a 404 now
		await Promise.all([
			getCategories(target.projectId!).refresh(),
			...(mergeIntoId ? [getCategoryUsage(mergeIntoId).refresh()] : []),
			...(exportId ? [getMarkers(exportId).refresh()] : []),
		]);

		return { success: true } as const;
	},
);

/**
 * The server can't rely on `page.params.export`: the client passes the open `exportId` so the
 * marker list shows the new name right away.
 */
export const renameCategory = command(
	v.object({
		id: v.string(),
		name: v.string(),
		exportId: v.optional(v.string()),
	}),
	async (data) => {
		await authorize("category", "update", { type: "category", id: data.id });
		assertCategoryName(data.name);
		const category = await prisma.category
			.update({
				where: { id: data.id },
				data: { name: data.name },
			})
			.catch(conflictOnDuplicate(data.name));
		void notifyCategories(category.projectId);
		await Promise.all([
			getCategories(category.projectId).refresh(),
			...(data.exportId ? [getMarkers(data.exportId).refresh()] : []),
		]);
		return category;
	},
);

// "#Done" closes markers in the NLE, a category of that name would close all of its markers
function assertCategoryName(name: string) {
	if (isReservedCategoryName(name)) {
		error(
			400,
			`"${RESERVED_CATEGORY_NAME}" can't be a category name: it closes markers in the NLE`,
		);
	}
}

function conflictOnDuplicate(name: string) {
	return (e: unknown): never => {
		if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
			error(409, `Category "${name}" already exists`);
		}
		throw e;
	};
}
