import { prisma } from "#lib/server/database.ts";
import type { Prisma } from "@postpin-io/shared/db";
import { getExportActivity } from "@postpin-io/shared/db/sql";

/**
 * "Updated" in the lists: the newest change of a thing and of everything in it, looked up when the
 * list loads instead of passed up on every write.
 *
 * - export: its own updatedAt, its markers' and their responses' (getExportActivity.sql)
 * - timeline: its own updatedAt and its exports'
 * - project: its own updatedAt, its categories' and the timelines the viewer may see
 *
 * Every updatedAt read here is set by hand when the content changes (Project, Timeline, Export,
 * Marker have no @updatedAt), so neither the sync's bookkeeping nor the worker's processing
 * counts. What leaves no row behind sets its parent's: a deleted export or timeline, markers
 * deleted or moved out of an export (see the touch functions below).
 */

type Row = { id: string; updatedAt: Date };
type Tx = Prisma.TransactionClient;

const newest = (a: Date, b: Date | null | undefined) => (b && b > a ? b : a);

/** The newest change of each export and its markers */
export async function exportActivity(exportIds: string[]): Promise<Map<string, Date>> {
	if (exportIds.length === 0) return new Map();
	const rows = await prisma.$queryRawTyped(getExportActivity([...new Set(exportIds)]));
	return new Map(rows.flatMap((r) => (r.id && r.at ? [[r.id, r.at]] : [])));
}

/** The newest change of each timeline and its exports */
export async function timelineActivity(timelines: Row[]): Promise<Map<string, Date>> {
	const exports = await prisma.export.findMany({
		where: { timelineId: { in: timelines.map((t) => t.id) } },
		select: { id: true, timelineId: true },
	});
	const byExport = await exportActivity(exports.map((e) => e.id));
	const result = new Map(timelines.map((t) => [t.id, t.updatedAt]));
	for (const e of exports) {
		const at = result.get(e.timelineId);
		if (at) result.set(e.timelineId, newest(at, byExport.get(e.id)));
	}
	return result;
}

/**
 * The newest change of each project, its categories and the timelines in `visibleTimelines`: a
 * member with access to some of its timelines only doesn't learn when the others changed.
 */
export async function projectActivity(
	projects: Row[],
	visibleTimelines: Prisma.TimelineWhereInput,
): Promise<Map<string, Date>> {
	const projectIds = projects.map((p) => p.id);
	const [timelines, categories] = await Promise.all([
		prisma.timeline.findMany({
			where: { AND: [{ projectId: { in: projectIds } }, visibleTimelines] },
			select: { id: true, projectId: true, updatedAt: true },
		}),
		prisma.category.groupBy({
			by: ["projectId"],
			where: { projectId: { in: projectIds } },
			_max: { updatedAt: true },
		}),
	]);
	const byTimeline = await timelineActivity(timelines);
	const result = new Map(projects.map((p) => [p.id, p.updatedAt]));
	const raise = (projectId: string, at: Date | null | undefined) => {
		const current = result.get(projectId);
		if (current) result.set(projectId, newest(current, at));
	};
	for (const c of categories) raise(c.projectId, c._max.updatedAt);
	for (const t of timelines) raise(t.projectId, byTimeline.get(t.id));
	return result;
}

/** The rows with their activity as updatedAt */
export const withActivity = <T extends Row>(rows: T[], activity: Map<string, Date>): T[] =>
	rows.map((r) => ({ ...r, updatedAt: activity.get(r.id) ?? r.updatedAt }));

/** Newest first */
export const byActivity = (a: Row, b: Row) =>
	b.updatedAt.getTime() - a.updatedAt.getTime() || a.id.localeCompare(b.id);

// ─── Setting updatedAt by hand ──────────────────────────────────────────────

/** For the data of a marker update that changes its content (fields, closed state, pointers) */
export const markerChanged = (now = new Date()) => ({ updatedAt: now });

/**
 * For changes the activity query can't see in the export's rows: markers deleted or moved out of
 * it, subtitles, cuts, a rename, the finished upload.
 */
export async function touchExports(tx: Tx, exportIds: string[], now = new Date()) {
	if (exportIds.length === 0) return;
	await tx.export.updateMany({
		where: { id: { in: [...new Set(exportIds)] } },
		data: { updatedAt: now },
	});
}

/** A rename, or one of its exports deleted */
export async function touchTimeline(tx: Tx, timelineId: string, now = new Date()) {
	await tx.timeline.updateMany({ where: { id: timelineId }, data: { updatedAt: now } });
}

/** A rename, one of its timelines or categories deleted */
export async function touchProject(tx: Tx, projectId: string, now = new Date()) {
	await tx.project.updateMany({ where: { id: projectId }, data: { updatedAt: now } });
}
