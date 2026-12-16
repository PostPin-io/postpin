import { beforeEach, describe, expect, it } from "vitest";
import {
	createMarker,
	pasteMarkers,
	updateMarker,
	updateMarkers,
} from "#lib/components/review/markers/markers.remote.ts";
import { contentWorld, type ContentWorld } from "../../../../../helpers/content-world.ts";
import { prisma } from "../../../../../helpers/db.ts";
import { expectStatus } from "../../../../../helpers/expect.ts";
import * as f from "../../../../../helpers/factories.ts";
import { signIn } from "../../../../../helpers/request-event.ts";

// Markers must stay on the export's timeline. Timeline here: 100 frames from 86400 → last 86499.
const snapshot = { startFrameIndex: 86400, durationFrameCount: 100 };

let w: ContentWorld;
let exp: Awaited<ReturnType<typeof f.createExport>>;

beforeEach(async () => {
	w = await contentWorld();
	exp = await f.createExport(w.tl1, { snapshot });
	signIn(w.owner.user, w.org.id);
});

const marker = (frame: number) => ({
	name: "m",
	description: "",
	frame,
	exportId: exp.id,
	categoryId: w.catA.id,
});

describe("createMarker", () => {
	it.each([86400, 86450, 86499])("accepts frame %i on the timeline", async (frame) => {
		expect((await createMarker(marker(frame))).frame).toBe(frame);
	});

	it.each([0, 86399, 86500, 999999])("400 for frame %i outside the timeline", async (frame) => {
		await expectStatus(createMarker(marker(frame)), 400);
		expect(await prisma.marker.count({ where: { exportId: exp.id } })).toBe(0);
	});

	it("a range may end on the last frame", async () => {
		// covers 86450 … 86499
		const m = await createMarker({ ...marker(86450), duration: 50 });
		expect(m).toMatchObject({ frame: 86450, duration: 50 });
	});

	it("400 for a range that runs past the end", async () => {
		await expectStatus(createMarker({ ...marker(86450), duration: 51 }), 400);
		expect(await prisma.marker.count({ where: { exportId: exp.id } })).toBe(0);
	});

	it("400 for a negative duration", async () => {
		await expectStatus(createMarker({ ...marker(86450), duration: -1 }), 400);
	});

	it("without duration it's a point marker", async () => {
		expect((await createMarker(marker(86450))).duration).toBe(0);
	});

	it("exports without a snapshot are not checked", async () => {
		const plain = await f.createExport(w.tl1);
		const m = await createMarker({ ...marker(5), exportId: plain.id });
		expect(m.frame).toBe(5);
	});
});

describe("updateMarker", () => {
	it("moving keeps the duration when it's left out", async () => {
		const m = await f.createMarker(exp, w.catA, { frame: 86410, duration: 20 });
		const res = await updateMarker({ ...marker(86420), id: m.id });
		expect(res).toMatchObject({ frame: 86420, duration: 20 });
	});

	it("400 when the kept duration would run past the end", async () => {
		const m = await f.createMarker(exp, w.catA, { frame: 86410, duration: 20 });
		await expectStatus(updateMarker({ ...marker(86490), id: m.id }), 400);
		expect(await prisma.marker.findUniqueOrThrow({ where: { id: m.id } })).toMatchObject({
			frame: 86410,
			duration: 20,
		});
	});

	it("changes the duration, 0 makes it a point marker", async () => {
		const m = await f.createMarker(exp, w.catA, { frame: 86410, duration: 20 });
		expect((await updateMarker({ ...marker(86410), id: m.id, duration: 89 })).duration).toBe(89);
		expect((await updateMarker({ ...marker(86410), id: m.id, duration: 0 })).duration).toBe(0);
	});

	it("moves a marker within the timeline", async () => {
		const m = await f.createMarker(exp, w.catA, { frame: 86410 });
		const res = await updateMarker({ ...marker(86499), id: m.id });
		expect(res.frame).toBe(86499);
	});

	it("400 when moving it past the end, and the marker stays put", async () => {
		const m = await f.createMarker(exp, w.catA, { frame: 86410 });
		await expectStatus(updateMarker({ ...marker(86500), id: m.id }), 400);
		expect((await prisma.marker.findUniqueOrThrow({ where: { id: m.id } })).frame).toBe(86410);
	});

	// A plugin sync can bring markers from past the render's end
	it("renames and recategorizes a marker outside the timeline without moving it", async () => {
		const vfx = await f.createCategory(w.projectA, { createdBy: w.owner.user });
		const m = await f.createMarker(exp, w.catA, { frame: 86600, duration: 10 });
		const res = await updateMarker({
			...marker(86600),
			id: m.id,
			name: "renamed",
			categoryId: vfx.id,
		});
		expect(res).toMatchObject({ name: "renamed", categoryId: vfx.id, frame: 86600 });
	});

	it("400 when a marker outside the timeline is moved or resized there", async () => {
		const m = await f.createMarker(exp, w.catA, { frame: 86600 });
		await expectStatus(updateMarker({ ...marker(86601), id: m.id }), 400);
		await expectStatus(updateMarker({ ...marker(86600), id: m.id, duration: 5 }), 400);
	});
});

describe("updateMarkers", () => {
	it("recategorizes markers outside the timeline, but doesn't shift them", async () => {
		const vfx = await f.createCategory(w.projectA, { createdBy: w.owner.user });
		const inside = await f.createMarker(exp, w.catA, { frame: 86410 });
		const outside = await f.createMarker(exp, w.catA, { frame: 86600 });
		const ids = [inside.id, outside.id];
		expect((await updateMarkers({ exportId: exp.id, ids, categoryId: vfx.id })).count).toBe(2);
		await expectStatus(updateMarkers({ exportId: exp.id, ids, shift: 1 }), 400);
		const after = await prisma.marker.findMany({ where: { id: { in: ids } } });
		expect(after.map((m) => [m.categoryId, m.frame]).sort()).toEqual([
			[vfx.id, 86410],
			[vfx.id, 86600],
		]);
	});
});

describe("pasteMarkers", () => {
	const fps = (fpsNumerator: number) => ({ fpsNumerator, fpsDenominator: 1, dropFrame: false });

	async function copied(
		frames: [number, number][],
		snapshot?: NonNullable<Parameters<typeof f.createExport>[1]>["snapshot"],
	) {
		const source = await f.createExport(w.tl1, snapshot ? { snapshot } : {});
		const markers: { id: string }[] = [];
		for (const [frame, duration] of frames) {
			markers.push(await f.createMarker(source, w.catA, { frame, duration }));
		}
		return {
			source,
			paste: (anchorFrame: number, over: Partial<Parameters<typeof pasteMarkers>[0]> = {}) =>
				pasteMarkers({
					sourceExportId: source.id,
					markerIds: markers.map((m) => m.id),
					targetExportId: exp.id,
					anchorFrame,
					fallbackCategoryId: w.catA.id,
					mode: "copy",
					...over,
				}),
		};
	}

	const pastedRanges = async () =>
		(
			await prisma.marker.findMany({
				where: { exportId: exp.id },
				select: { frame: true, duration: true },
				orderBy: { frame: "asc" },
			})
		).map((m) => [m.frame, m.duration]);

	it("pastes when every marker lands on the timeline", async () => {
		const { paste } = await copied([
			[1000, 0],
			[1030, 0],
		]);
		expect(await paste(86469)).toMatchObject({ status: "done", count: 2 });
		expect(await pastedRanges()).toEqual([
			[86469, 0],
			[86499, 0],
		]);
	});

	it("keeps durations; a range may end on the last frame", async () => {
		const { paste } = await copied([[1000, 30]]);
		await paste(86470);
		expect(await pastedRanges()).toEqual([[86470, 30]]);
	});

	it("asks, and writes nothing, when markers would land after the end", async () => {
		const { paste } = await copied([
			[1000, 0],
			[1030, 0],
			[1040, 0],
		]);
		// lands at 86470, 86500 and 86510: the last frame is 86499
		expect(await paste(86470)).toEqual({
			status: "decide",
			question: "outside",
			count: 3,
			outsideCount: 2,
		});
		expect(await prisma.marker.count({ where: { exportId: exp.id } })).toBe(0);
	});

	it("asks separately about a range that starts on the timeline and runs past the end", async () => {
		const { paste } = await copied([
			[1000, 0],
			[1010, 30],
		]);
		expect(await paste(86461)).toEqual({
			status: "decide",
			question: "partial",
			count: 2,
			partialCount: 1,
		});
		expect(await prisma.marker.count({ where: { exportId: exp.id } })).toBe(0);
	});

	it("asks about markers after the end first, then about ranges running past it", async () => {
		const { paste } = await copied([
			[1000, 0],
			[1030, 25],
			[1060, 0],
		]);
		// lands at 86450, 86480+25 (runs past) and 86510 (after the end)
		expect(await paste(86450)).toMatchObject({ question: "outside", outsideCount: 1 });
		expect(await paste(86450, { outside: "fit" })).toMatchObject({
			question: "partial",
			partialCount: 1,
		});
		expect(await paste(86450, { outside: "fit", partial: "skip" })).toEqual({
			status: "done",
			count: 2,
			deleted: 0,
			leftOut: 1,
			fitted: 1,
			trimmed: 0,
		});
		expect(await pastedRanges()).toEqual([
			[86450, 0],
			[86499, 0],
		]);
	});

	it("trim: a range running past the end is cut off there", async () => {
		const { paste } = await copied([[1000, 30]]);
		expect(await paste(86480, { partial: "trim" })).toMatchObject({
			status: "done",
			count: 1,
			trimmed: 1,
		});
		expect(await pastedRanges()).toEqual([[86480, 20]]);
	});

	it("skip: pastes only the markers that fit", async () => {
		const { paste } = await copied([
			[1000, 0],
			[1030, 0],
			[1040, 30],
		]);
		expect(await paste(86465, { outside: "skip" })).toEqual({
			status: "done",
			count: 2,
			deleted: 0,
			leftOut: 1,
			fitted: 0,
			trimmed: 0,
		});
		expect(await pastedRanges()).toEqual([
			[86465, 0],
			[86495, 0],
		]);
	});

	it("skip with nothing that fits pastes nothing", async () => {
		// longer than the whole timeline: fits nowhere
		const { paste } = await copied([[1000, 200]]);
		expect(await paste(86400, { partial: "skip" })).toMatchObject({
			status: "done",
			count: 0,
			leftOut: 1,
		});
	});

	it("fit and trim: markers after the end go to the end, ranges running past it are cut off", async () => {
		const { paste } = await copied([
			[1000, 0],
			[1010, 20],
			[1050, 0],
			[1060, 10],
		]);
		// lands at 86480 (fits), 86490+20 (runs past), 86530 (after), 86540+10 (after)
		expect(await paste(86480, { outside: "fit", partial: "trim" })).toMatchObject({
			status: "done",
			count: 4,
			fitted: 2,
			trimmed: 1,
		});
		expect(await pastedRanges()).toEqual([
			[86480, 0],
			[86490, 10],
			[86490, 10],
			[86499, 0],
		]);
	});

	it("cut + skip: the markers left out stay where they were, still cut", async () => {
		const { source, paste } = await copied([
			[1000, 0],
			[1100, 0],
		]);
		const ids = (
			await prisma.marker.findMany({ where: { exportId: source.id }, orderBy: { frame: "asc" } })
		).map((m) => m.id);
		await prisma.markerClipboard.create({
			data: { userId: w.owner.user.id, sourceExportId: source.id, markerIds: ids, mode: "cut" },
		});
		await paste(86450, { mode: "cut", outside: "skip" });
		expect(await prisma.marker.findUniqueOrThrow({ where: { id: ids[0] } })).toMatchObject({
			exportId: exp.id,
			frame: 86450,
		});
		expect(await prisma.marker.findUniqueOrThrow({ where: { id: ids[1] } })).toMatchObject({
			exportId: source.id,
			frame: 1100,
		});
		expect(
			await prisma.markerClipboard.findUniqueOrThrow({ where: { userId: w.owner.user.id } }),
		).toMatchObject({ markerIds: [ids[1]], mode: "cut" });
	});

	describe("frame rates", () => {
		beforeEach(async () => {
			exp = await f.createExport(w.tl1, { snapshot: { ...snapshot, frameRate: fps(50) } });
		});

		it("asks, and writes nothing, when the exports run at different rates", async () => {
			const { paste } = await copied([[1000, 0]], {
				...snapshot,
				startFrameIndex: 0,
				durationFrameCount: 5000,
				frameRate: fps(25),
			});
			expect(await paste(86400)).toEqual({
				status: "decide",
				question: "frameRate",
				count: 1,
				sourceFrameRate: fps(25),
				targetFrameRate: fps(50),
			});
			expect(await prisma.marker.count({ where: { exportId: exp.id } })).toBe(0);
		});

		it("convert keeps the timing, keep the frame counts", async () => {
			const source = { startFrameIndex: 0, durationFrameCount: 5000, frameRate: fps(25) };
			const { paste } = await copied(
				[
					[1000, 0],
					[1010, 5],
				],
				source,
			);
			await paste(86400, { frameRate: "convert" });
			expect(await pastedRanges()).toEqual([
				[86400, 0],
				[86420, 10],
			]);
			await prisma.marker.deleteMany({ where: { exportId: exp.id } });
			await paste(86400, { frameRate: "keep" });
			expect(await pastedRanges()).toEqual([
				[86400, 0],
				[86410, 5],
			]);
		});

		it("asks about the timeline after the frame rate, with the converted frames", async () => {
			const source = { startFrameIndex: 0, durationFrameCount: 5000, frameRate: fps(25) };
			const { paste } = await copied(
				[
					[1000, 0],
					[1040, 0],
				],
				source,
			);
			// 40 frames at 25 fps are 80 at 50: past the end only when converted
			expect(await paste(86450, { frameRate: "keep" })).toMatchObject({ status: "done" });
			await prisma.marker.deleteMany({ where: { exportId: exp.id } });
			expect(await paste(86450, { frameRate: "convert" })).toMatchObject({
				status: "decide",
				question: "outside",
				outsideCount: 1,
			});
		});

		it("same rate in other numbers: no question", async () => {
			const source = {
				startFrameIndex: 0,
				durationFrameCount: 5000,
				frameRate: { fpsNumerator: 100, fpsDenominator: 2, dropFrame: false },
			};
			const { paste } = await copied([[1000, 0]], source);
			expect(await paste(86400)).toMatchObject({ status: "done", count: 1 });
		});
	});
});
