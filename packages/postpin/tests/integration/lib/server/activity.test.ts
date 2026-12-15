import { beforeEach, describe, expect, it } from "vitest";
import { OrgRole } from "@postpin-io/shared/db/enums";
import { exportActivity, projectActivity, timelineActivity } from "#lib/server/activity.ts";
import { accessibleTimelines } from "#lib/server/org-access.ts";
import {
	createPointer,
	deleteMarker,
	undoMarkers,
	updateMarker,
} from "#lib/components/review/markers/markers.remote.ts";
import { deleteExport, renameExport } from "#lib/components/exports/exports.remote.ts";
import { deleteTimeline, renameTimeline } from "#lib/components/timelines/timelines.remote.ts";
import { renameProject } from "#lib/components/projects/projects.remote.ts";
import { getExportList } from "../../../../src/routes/(root)/projects/[project]/timelines/[timeline]/exports/exportlist.remote.ts";
import { getTimelines } from "../../../../src/routes/(root)/projects/[project]/timeline.remote.ts";
import { getProjects } from "../../../../src/routes/(root)/dashboard/project.remote.ts";
import { MarkerController } from "../../../../src/api/controllers/MarkerController.ts";
import { ProjectController } from "../../../../src/api/controllers/ProjectController.ts";
import { contentWorld, signInAs, type ContentWorld } from "../../../helpers/content-world.ts";
import { hapiRequest, signInApi } from "../../../helpers/api.ts";
import { prisma } from "../../../helpers/db.ts";
import * as f from "../../../helpers/factories.ts";
import { signIn } from "../../../helpers/request-event.ts";

let w: ContentWorld;

beforeEach(async () => {
	w = await contentWorld();
});

const OLD = new Date("2026-01-01T00:00:00Z");
const LATER = new Date("2026-02-01T00:00:00Z");

/** Everything as if it was last changed long ago, so a change shows */
async function ageEverything() {
	const data = { updatedAt: OLD };
	await prisma.project.updateMany({ data });
	await prisma.timeline.updateMany({ data });
	await prisma.export.updateMany({ data });
	await prisma.marker.updateMany({ data });
	await prisma.response.updateMany({ data });
	await prisma.category.updateMany({ data });
}

const recent = (d: Date | undefined) => !!d && Date.now() - d.getTime() < 60_000;
/** A project or timeline as the list loaded it, after ageEverything */
const row = (r: { id: string }) => ({ id: r.id, updatedAt: OLD });

describe("activity", () => {
	beforeEach(ageEverything);

	it("export: its own updatedAt without markers, else the newest marker or response", async () => {
		expect((await exportActivity([w.exp1.id])).get(w.exp1.id)).toEqual(OLD);

		const m = await f.createMarker(w.exp1, w.catA);
		await prisma.marker.update({ where: { id: m.id }, data: { updatedAt: LATER } });
		expect((await exportActivity([w.exp1.id])).get(w.exp1.id)).toEqual(LATER);

		const later = new Date(LATER.getTime() + 1000);
		await prisma.response.create({ data: { markerId: m.id, content: "hi", updatedAt: later } });
		const activity = await exportActivity([w.exp1.id, w.exp1b.id]);
		expect(activity.get(w.exp1.id)).toEqual(later);
		expect(activity.get(w.exp1b.id)).toEqual(OLD);
	});

	it("timeline: the newest of itself and its exports", async () => {
		await prisma.export.update({ where: { id: w.exp1b.id }, data: { updatedAt: LATER } });
		const activity = await timelineActivity([row(w.tl1), row(w.tl2)]);
		expect(activity.get(w.tl1.id)).toEqual(LATER);
		expect(activity.get(w.tl2.id)).toEqual(OLD);
	});

	it("project: its categories and the timelines the member may see", async () => {
		const member = await signInAs(w.org, OrgRole.MEMBER, [{ timelineId: w.tl1.id }]);
		const visible = accessibleTimelines({ ...member, organizationId: w.org.id });
		await prisma.export.update({ where: { id: w.exp2.id }, data: { updatedAt: LATER } });

		expect((await projectActivity([row(w.projectA)], visible)).get(w.projectA.id)).toEqual(OLD);
		const all = accessibleTimelines({ ...w.owner, organizationId: w.org.id });
		expect((await projectActivity([row(w.projectA)], all)).get(w.projectA.id)).toEqual(LATER);

		const later = new Date(LATER.getTime() + 1000);
		await prisma.category.update({ where: { id: w.catA.id }, data: { updatedAt: later } });
		expect((await projectActivity([row(w.projectA)], visible)).get(w.projectA.id)).toEqual(later);
	});

	it("the sync's bookkeeping and the worker's processing don't count", async () => {
		const m = await f.createMarker(w.exp1, w.catA);
		await prisma.marker.update({ where: { id: m.id }, data: { updatedAt: OLD } });
		await prisma.marker.update({
			where: { id: m.id },
			data: { nleId: "nle-1", nleTimelineId: "tl", syncHash: "h" },
		});
		await prisma.export.update({
			where: { id: w.exp1.id },
			data: { cutListError: "x", timelineSnapshot: {} },
		});
		await prisma.timeline.update({ where: { id: w.tl1.id }, data: { nleTimelineId: "tl" } });
		await prisma.project.update({ where: { id: w.projectA.id }, data: { nleProjectId: "p" } });

		expect((await exportActivity([w.exp1.id])).get(w.exp1.id)).toEqual(OLD);
		const all = accessibleTimelines({ ...w.owner, organizationId: w.org.id });
		expect((await projectActivity([row(w.projectA)], all)).get(w.projectA.id)).toEqual(OLD);
	});
});

describe("what sets updatedAt", () => {
	const exportOf = (id: string) => prisma.export.findUniqueOrThrow({ where: { id } });
	const markerOf = (id: string) => prisma.marker.findUniqueOrThrow({ where: { id } });

	beforeEach(() => signIn(w.owner.user, w.org.id));

	it("editing a marker updates it, so its export, timeline and project", async () => {
		const m = await f.createMarker(w.exp1, w.catA);
		await ageEverything();
		await updateMarker({
			id: m.id,
			name: "Renamed",
			description: "",
			frame: 0,
			categoryId: w.catA.id,
		});
		expect(recent((await markerOf(m.id)).updatedAt)).toBe(true);

		const { exports } = await getExportList(w.tl1.id);
		expect(recent(exports.find((e) => e.id === w.exp1.id)?.updatedAt)).toBe(true);
		expect(recent(exports.find((e) => e.id === w.exp1b.id)?.updatedAt)).toBe(false);
		const { timelines } = await getTimelines(w.projectA.id);
		expect(recent(timelines.find((t) => t.id === w.tl1.id)?.updatedAt)).toBe(true);
		expect(recent(timelines.find((t) => t.id === w.tl2.id)?.updatedAt)).toBe(false);
		const { projects } = await getProjects();
		expect(recent(projects.find((p) => p.id === w.projectA.id)?.updatedAt)).toBe(true);
		expect(recent(projects.find((p) => p.id === w.projectB.id)?.updatedAt)).toBe(false);
	});

	it("deleting a marker updates its export, and so does its undo", async () => {
		const m = await f.createMarker(w.exp1, w.catA);
		await ageEverything();
		await deleteMarker(m.id);
		expect(recent((await exportOf(w.exp1.id)).updatedAt)).toBe(true);

		await ageEverything();
		await undoMarkers({});
		expect(recent((await markerOf(m.id)).updatedAt)).toBe(true);
	});

	it("a pointer updates its marker", async () => {
		const m = await f.createMarker(w.exp1, w.catA);
		await ageEverything();
		await createPointer({ markerId: m.id, geometry: { kind: "ARROW", x: 0.5, y: 0.5 } });
		expect(recent((await markerOf(m.id)).updatedAt)).toBe(true);
	});

	it("renames update the thing, deletes its parent", async () => {
		await ageEverything();
		await renameExport({ id: w.exp1.id, name: "New" });
		await renameTimeline({ id: w.tl2.id, projectId: w.projectA.id, name: "New" });
		await renameProject({ id: w.projectB.id, name: "New" });
		expect(recent((await exportOf(w.exp1.id)).updatedAt)).toBe(true);
		expect(
			recent((await prisma.timeline.findUniqueOrThrow({ where: { id: w.tl2.id } })).updatedAt),
		).toBe(true);
		expect(
			recent((await prisma.project.findUniqueOrThrow({ where: { id: w.projectB.id } })).updatedAt),
		).toBe(true);

		await ageEverything();
		await deleteExport({ id: w.exp1b.id });
		await deleteTimeline({ id: w.tlB.id, projectId: w.projectB.id });
		expect(
			recent((await prisma.timeline.findUniqueOrThrow({ where: { id: w.tl1.id } })).updatedAt),
		).toBe(true);
		expect(
			recent((await prisma.project.findUniqueOrThrow({ where: { id: w.projectB.id } })).updatedAt),
		).toBe(true);
	});
});

describe("plugins", () => {
	const markers = new MarkerController();

	it("a push only updates markers whose content changed", async () => {
		const same = await f.createMarker(w.exp1, w.catA, { frame: 1 });
		const changed = await f.createMarker(w.exp1, w.catA, { frame: 2 });
		await ageEverything();
		await signInApi(w.owner.user, w.org.id);

		const upsert = (m: typeof same, name = m.name) => ({
			id: m.id,
			name,
			description: null,
			frame: m.frame,
			categoryId: w.catA.id,
			nleId: `nle-${m.id}`,
			syncHash: "hash",
		});
		await markers.syncMarkers(w.projectA.id, w.tl1.id, w.exp1.id, {
			nleTimelineId: "nle-tl",
			hostName: "Resolve",
			nleMarkers: [],
			upserts: [upsert(same), upsert(changed, "Changed in the NLE")],
			deleteIds: [],
			summary: {},
		});
		const after = await prisma.marker.findMany({ where: { exportId: w.exp1.id } });
		expect(after.find((m) => m.id === same.id)).toMatchObject({
			nleId: `nle-${same.id}`,
			updatedAt: OLD,
		});
		expect(recent(after.find((m) => m.id === changed.id)?.updatedAt)).toBe(true);
	});

	it("deleting markers by a push updates the export; the project list is sorted by activity", async () => {
		const m = await f.createMarker(w.exp2, w.catA);
		await ageEverything();
		await prisma.project.update({ where: { id: w.projectB.id }, data: { updatedAt: LATER } });
		await signInApi(w.owner.user, w.org.id);

		await markers.syncMarkers(w.projectA.id, w.tl2.id, w.exp2.id, {
			nleTimelineId: "nle-tl",
			hostName: "Resolve",
			nleMarkers: [],
			upserts: [],
			deleteIds: [m.id],
			summary: {},
		});
		expect(
			recent((await prisma.export.findUniqueOrThrow({ where: { id: w.exp2.id } })).updatedAt),
		).toBe(true);

		const list = await new ProjectController().getProjects(hapiRequest());
		expect(list.map((p) => p.id)).toEqual([w.projectA.id, w.projectB.id]);
		expect(recent(list[0]!.updatedAt)).toBe(true);
	});
});
