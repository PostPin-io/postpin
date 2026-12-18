import { beforeEach, describe, expect, it } from "vitest";
import { Persona } from "../../../../../../../../helpers/persona.ts";
import { getExportList } from "../../../../../../../../../src/routes/(root)/projects/[project]/timelines/[timeline]/exports/exportlist.remote.ts";
import {
	contentWorld,
	signInAs,
	type ContentWorld,
} from "../../../../../../../../helpers/content-world.ts";
import { prisma } from "../../../../../../../../helpers/db.ts";
import { expectStatus } from "../../../../../../../../helpers/expect.ts";
import { signIn, signOut } from "../../../../../../../../helpers/request-event.ts";
import { storedExport } from "../../../../../../../../helpers/storage.ts";
import { fakes } from "../../../../../../../../helpers/fakes.ts";

const { OWNER, ADMIN, MEMBER, REVIEWER } = Persona;

let w: ContentWorld;

beforeEach(async () => {
	w = await contentWorld();
});

describe("getExportList", () => {
	it("401 when signed out", async () => {
		signOut();
		await expectStatus(getExportList(w.tl1.id), 401);
	});

	it("404 for another org's timeline and for an unknown one", async () => {
		signIn(w.owner.user, w.org.id);
		await expectStatus(getExportList(w.otherTl.id), 404);
		await expectStatus(getExportList("nope"), 404);
	});

	it.each([MEMBER, REVIEWER])("404 for a %s with a grant on another timeline", async (role) => {
		await signInAs(w.org, role, [{ timelineId: w.tl2.id }]);
		await expectStatus(getExportList(w.tl1.id), 404);
	});

	it("only the timeline's exports, newest first, with media", async () => {
		await prisma.export.update({ where: { id: w.exp1.id }, data: { createdAt: new Date(1000) } });
		await prisma.export.update({ where: { id: w.exp1b.id }, data: { createdAt: new Date(2000) } });
		await signInAs(w.org, REVIEWER, [{ timelineId: w.tl1.id }]);

		const { exports: list } = await getExportList(w.tl1.id);
		expect(list.map((e) => e.id)).toEqual([w.exp1b.id, w.exp1.id]);
		expect(list[1]!.media?.id).toBe(w.exp1.mediaId);
		expect(list[0]!.media).toBeNull();
		expect(list[0]!.storage).toBeNull();
	});

	it("storage size per file of the export's media", async () => {
		const exp = await storedExport(w.tl2, {
			original: 1000,
			proxies: [300, 100],
			images: { thumbnail: 5, seekSprites: 20, shotThumbnails: 25 },
		});
		signIn(w.owner.user, w.org.id);

		const { exports: list } = await getExportList(w.tl2.id);
		expect(list.find((e) => e.id === exp.id)!.storage).toEqual({
			files: [
				{ label: "Original", size: 1000n },
				{ label: "Proxy 1080p", size: 300n },
				{ label: "Proxy 720p", size: 100n },
				{ label: "Images", size: 50n },
			],
			total: 1450n,
		});
	});

	it.each([
		[OWNER, [], true],
		[ADMIN, [], true],
		[MEMBER, ["timeline"], true],
		[MEMBER, ["project"], true],
		[REVIEWER, ["project"], false],
	] as const)("%s with %j grant: canRename / canDelete = %s", async (role, grants, expected) => {
		await signInAs(
			w.org,
			role,
			grants.map((g) =>
				g === "project" ? { projectId: w.projectA.id } : { timelineId: w.tl1.id },
			),
		);
		const { exports: list } = await getExportList(w.tl1.id);
		expect(list.map((e) => [e.canRename, e.canDelete])).toEqual([
			[expected, expected],
			[expected, expected],
		]);
	});

	it.each([
		[OWNER, [], true],
		[MEMBER, ["timeline"], true],
		[REVIEWER, ["timeline"], false],
	] as const)("%s with %j grant: canUpload = %s", async (role, grants, expected) => {
		await signInAs(
			w.org,
			role,
			grants.map(() => ({ timelineId: w.tl1.id })),
		);
		expect((await getExportList(w.tl1.id)).canUpload).toBe(expected);
	});

	it("says what the worker is doing with an export that is processing", async () => {
		const exp = await storedExport(w.tl2, { original: 10, status: "PROCESSING" });
		fakes.getFlow = () => ({
			job: { id: exp.mediaId },
			children: [
				{ job: { id: "a", name: "sceneDetect", data: {}, getState: async () => "active" } },
			],
		});
		signIn(w.owner.user, w.org.id);
		const { exports } = await getExportList(w.tl2.id);
		expect(exports.find((e) => e.id === exp.id)!.processingStep).toBe("detecting-cuts");

		fakes.getFlow = () => undefined;
		const again = await getExportList(w.tl2.id);
		expect(again.exports.find((e) => e.id === exp.id)!.processingStep).toBe("processing");
		expect(
			again.exports.filter((e) => e.id !== exp.id).every((e) => e.processingStep === null),
		).toBe(true);
	});

	it("shows how far the plugin's upload is and how long it was silent, until it is complete", async () => {
		const exp = await storedExport(w.tl2, { original: 10, status: "PENDING" });
		const report = { source: "Premiere Pro", original: { uploadedBytes: 4, totalBytes: 10 } };
		await prisma.media.update({
			where: { id: exp.mediaId! },
			data: { uploadProgress: report, uploadProgressAt: new Date(Date.now() - 5000) },
		});
		signIn(w.owner.user, w.org.id);

		const upload = (await getExportList(w.tl2.id)).exports.find((e) => e.id === exp.id)!;
		expect(upload.clientUpload?.report).toEqual(report);
		expect(upload.clientUpload?.silentForMs).toBeGreaterThanOrEqual(5000);

		await prisma.media.update({ where: { id: exp.mediaId! }, data: { status: "PROCESSING" } });
		const done = (await getExportList(w.tl2.id)).exports.find((e) => e.id === exp.id)!;
		expect(done.clientUpload).toBeNull();
	});
});

describe("getExportList: the faces on the access button", () => {
	it("counts who sees just that export, not the other ones", async () => {
		const onExport = await signInAs(w.org, REVIEWER, [{ exportId: w.exp1.id }]);
		signIn(w.owner.user, w.org.id);
		const res = await getExportList(w.tl1.id);
		const of = (id: string) => res.exports.find((e) => e.id === id)!.access;
		expect(of(w.exp1.id)?.count).toBe(2);
		expect(of(w.exp1.id)?.people[0]!.key).toBe(`member:${onExport.id}`);
		expect(of(w.exp1b.id)?.count).toBe(1);
	});

	it("none for a reviewer", async () => {
		await signInAs(w.org, REVIEWER, [{ timelineId: w.tl1.id }]);
		const res = await getExportList(w.tl1.id);
		expect(res.exports.every((e) => e.access === null)).toBe(true);
	});
});
