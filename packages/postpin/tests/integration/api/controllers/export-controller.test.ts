import { beforeEach, describe, expect, it, vi } from "vitest";
import { Persona } from "../../../helpers/persona.ts";
import type { TimelineSnapshot } from "@postpin-io/shared/types/TimelineSnapshot";
import { webUploadSnapshot } from "@postpin-io/shared/logic/web-upload";
import { ExportController } from "../../../../src/api/controllers/ExportController.ts";
import { prisma } from "../../../helpers/db.ts";
import * as f from "../../../helpers/factories.ts";
import { fakeMultipart } from "../../../helpers/fake-bucket.ts";
import { fakes } from "../../../helpers/fakes.ts";
import { expectHttpError, expectPluginRoleError, signInApi } from "../../../helpers/api.ts";
import { apiWorld, signInAs, type ApiWorld } from "../../../helpers/api-world.ts";
import { signOut } from "../../../helpers/request-event.ts";
import { storedExport } from "../../../helpers/storage.ts";

const { OWNER, ADMIN, MEMBER, REVIEWER } = Persona;
const MiB = 1024 * 1024;

let w: ApiWorld;
const controller = new ExportController();

beforeEach(async () => {
	w = await apiWorld();
	// S3 answers CreateMultipartUpload with an upload id
	fakes.s3Respond = (call) =>
		call.command === "CreateMultipartUploadCommand" ? { UploadId: "upload-1" } : {};
});

const snapshot = { id: "tl", name: "Timeline", tracks: [] } as unknown as TimelineSnapshot;
const s3Commands = () => fakes.s3.map((c) => c.command);

/** Export in tl1 with media in `status` */
async function exportWithMedia(status: "PENDING" | "PROCESSING" | "COMPLETED") {
	const exp = await f.createExport(w.tl1, { media: true });
	await prisma.media.update({ where: { id: exp.mediaId! }, data: { status } });
	return exp;
}

// ─── getExports ─────────────────────────────────────────────────────────────

describe("getExports", () => {
	it("lists the timeline's exports, newest first", async () => {
		const newer = await f.createExport(w.tl1);
		await signInApi(w.owner.user, w.org.id);
		const { exports } = await controller.getExports(w.projectA.id, w.tl1.id);
		expect(exports.map((e) => e.id)).toEqual([newer.id, w.exp1.id]);
		expect(Object.keys(exports[0]!).sort()).toEqual(["createdAt", "id", "name"]);
	});

	it("shows only uploaded originals in history, including those still processing", async () => {
		await signInApi(w.owner.user, w.org.id);
		const uploaded = await exportWithMedia("COMPLETED");
		const processing = await exportWithMedia("PROCESSING");
		const proxiesOnly = await exportWithMedia("COMPLETED");
		await prisma.media.update({
			where: { id: proxiesOnly.mediaId! },
			data: { originalPending: true },
		});
		await exportWithMedia("PENDING");
		const other = await f.createExport(w.tl2, { media: true });
		await prisma.media.update({ where: { id: other.mediaId! }, data: { status: "COMPLETED" } });

		const { exports } = await controller.getExports(w.projectA.id, w.tl1.id, true);
		expect(exports).toHaveLength(2);
		expect(exports).toContainEqual({
			id: uploaded.id,
			name: uploaded.name,
			createdAt: uploaded.createdAt,
		});
		expect(exports).toContainEqual({
			id: processing.id,
			name: processing.name,
			createdAt: processing.createdAt,
		});
	});

	it("reviewer gets the plugin role error, even with a timeline grant", async () => {
		await signInAs(w, REVIEWER, { timelineId: w.tl1.id });
		await expectPluginRoleError(controller.getExports(w.projectA.id, w.tl1.id));
	});

	it("404 for a timeline outside the member's grants", async () => {
		await signInAs(w, MEMBER, { timelineId: w.tl1.id });
		await expectHttpError(controller.getExports(w.projectA.id, w.tl2.id), 404);
	});

	it("404 when the timeline is not in the project of the path", async () => {
		await signInApi(w.owner.user, w.org.id);
		await expectHttpError(controller.getExports(w.projectB.id, w.tl1.id), 404);
	});

	it("404 for a timeline of another org", async () => {
		await signInApi(w.owner.user, w.org.id);
		await expectHttpError(controller.getExports(w.otherProject.id, w.otherTimeline.id), 404);
	});

	it("401 when not signed in", async () => {
		signOut();
		await expectHttpError(controller.getExports(w.projectA.id, w.tl1.id), 401);
	});
});

// ─── createExport ───────────────────────────────────────────────────────────

describe("createExport", () => {
	const noNle = { nleTimelineId: null, nleProjectId: null };

	it.each([OWNER, ADMIN])("%s creates an export", async (role) => {
		await signInAs(w, role);
		const { id } = await controller.createExport(w.projectA.id, w.tl1.id, noNle);
		const exp = await prisma.export.findUniqueOrThrow({ where: { id } });
		expect(exp).toMatchObject({ timelineId: w.tl1.id, mediaId: null });
		expect(exp.name).toMatch(/^Export \d{4}-\d\d-\d\dT/);
	});

	it("takes the name the plugin gives, trimmed; an empty one gets the default", async () => {
		await signInAs(w, OWNER);
		const named = await controller.createExport(w.projectA.id, w.tl1.id, {
			...noNle,
			name: "  Cut 3 for the client ",
		});
		const empty = await controller.createExport(w.projectA.id, w.tl1.id, { ...noNle, name: " " });
		expect((await prisma.export.findUniqueOrThrow({ where: { id: named.id } })).name).toBe(
			"Cut 3 for the client",
		);
		expect((await prisma.export.findUniqueOrThrow({ where: { id: empty.id } })).name).toMatch(
			/^Export /,
		);
	});

	it("400 for a name longer than 100 characters", async () => {
		await signInAs(w, OWNER);
		await expectHttpError(
			controller.createExport(w.projectA.id, w.tl1.id, { ...noNle, name: "x".repeat(101) }),
			400,
		);
	});

	it("remembers who created the export, for the user's storage quota", async () => {
		const member = await signInAs(w, MEMBER, { timelineId: w.tl1.id });
		const { id } = await controller.createExport(w.projectA.id, w.tl1.id, noNle);
		const exp = await prisma.export.findUniqueOrThrow({ where: { id } });
		expect(exp.uploadedById).toBe(member.user.id);
	});

	it("member with a grant creates an export", async () => {
		await signInAs(w, MEMBER, { timelineId: w.tl1.id });
		const { id } = await controller.createExport(w.projectA.id, w.tl1.id, noNle);
		expect(await prisma.export.count({ where: { id, timelineId: w.tl1.id } })).toBe(1);
	});

	it("reviewer with a grant gets the plugin role error, not a bare 403", async () => {
		await signInAs(w, REVIEWER, { projectId: w.projectA.id });
		await expectPluginRoleError(controller.createExport(w.projectA.id, w.tl1.id, noNle));
		expect(await prisma.export.count()).toBe(4);
	});

	it("member without a grant gets 404", async () => {
		await signInAs(w, MEMBER);
		await expectHttpError(controller.createExport(w.projectA.id, w.tl1.id, noNle), 404);
	});

	it("404 for a timeline of another org", async () => {
		await signInApi(w.owner.user, w.org.id);
		await expectHttpError(
			controller.createExport(w.otherProject.id, w.otherTimeline.id, noNle),
			404,
		);
	});

	it("404 when the path's project doesn't own the timeline, and nothing is changed", async () => {
		await signInApi(w.owner.user, w.org.id);
		await expectHttpError(
			controller.createExport(w.otherProject.id, w.tl1.id, {
				nleTimelineId: null,
				nleProjectId: "x",
			}),
			404,
		);
		const p = await prisma.project.findUniqueOrThrow({ where: { id: w.otherProject.id } });
		expect(p.nleProjectId).toBeNull();
	});

	it("links the timeline and project to their NLE ids", async () => {
		await signInApi(w.owner.user, w.org.id);
		await controller.createExport(w.projectA.id, w.tl1.id, {
			nleTimelineId: "nle-tl",
			nleProjectId: "nle-p",
		});
		const tl = await prisma.timeline.findUniqueOrThrow({ where: { id: w.tl1.id } });
		const p = await prisma.project.findUniqueOrThrow({ where: { id: w.projectA.id } });
		expect(tl.nleTimelineId).toBe("nle-tl");
		expect(p.nleProjectId).toBe("nle-p");
	});

	it("moves NLE ids that sit on another timeline/project of the same org", async () => {
		await prisma.timeline.update({ where: { id: w.tlB.id }, data: { nleTimelineId: "nle-tl" } });
		await prisma.project.update({ where: { id: w.projectB.id }, data: { nleProjectId: "nle-p" } });
		await signInApi(w.owner.user, w.org.id);
		await controller.createExport(w.projectA.id, w.tl1.id, {
			nleTimelineId: "nle-tl",
			nleProjectId: "nle-p",
		});

		expect(
			(await prisma.timeline.findUniqueOrThrow({ where: { id: w.tlB.id } })).nleTimelineId,
		).toBeNull();
		expect(
			(await prisma.project.findUniqueOrThrow({ where: { id: w.projectB.id } })).nleProjectId,
		).toBeNull();
		expect(
			(await prisma.timeline.findUniqueOrThrow({ where: { id: w.tl1.id } })).nleTimelineId,
		).toBe("nle-tl");
	});

	it("null NLE ids unlink the timeline and project", async () => {
		await prisma.timeline.update({ where: { id: w.tl1.id }, data: { nleTimelineId: "nle-tl" } });
		await prisma.project.update({ where: { id: w.projectA.id }, data: { nleProjectId: "nle-p" } });
		await signInApi(w.owner.user, w.org.id);
		await controller.createExport(w.projectA.id, w.tl1.id, noNle);
		expect(
			(await prisma.timeline.findUniqueOrThrow({ where: { id: w.tl1.id } })).nleTimelineId,
		).toBeNull();
		expect(
			(await prisma.project.findUniqueOrThrow({ where: { id: w.projectA.id } })).nleProjectId,
		).toBeNull();
	});

	// BUG: nleProjectId / nleTimelineId are globally @unique in the schema, but createExport only frees
	// them inside the caller's org. The same NLE project used in a second org makes the create fail.
	it("works when another org already uses the same NLE ids, without touching that org", async () => {
		await prisma.timeline.update({
			where: { id: w.otherTimeline.id },
			data: { nleTimelineId: "nle-tl" },
		});
		await prisma.project.update({
			where: { id: w.otherProject.id },
			data: { nleProjectId: "nle-p" },
		});
		await signInApi(w.owner.user, w.org.id);

		const { id } = await controller.createExport(w.projectA.id, w.tl1.id, {
			nleTimelineId: "nle-tl",
			nleProjectId: "nle-p",
		});

		expect(id).toBeTruthy();
		const otherTl = await prisma.timeline.findUniqueOrThrow({
			where: { id: w.otherTimeline.id },
		});
		expect(otherTl.nleTimelineId).toBe("nle-tl");
	});
});

// ─── initUpload ─────────────────────────────────────────────────────────────

describe("initUpload", () => {
	it.each([0, -1, 1.5, Number.NaN])("400 for fileSize %s", async (fileSize) => {
		await signInApi(w.owner.user, w.org.id);
		await expectHttpError(
			controller.initUpload(w.projectA.id, w.tl1.id, w.exp1.id, { fileSize }),
			400,
		);
		expect(fakes.s3).toEqual([]);
	});

	it("creates pending media and a multipart upload with presigned part URLs", async () => {
		await signInAs(w, MEMBER, { projectId: w.projectA.id });
		const res = await controller.initUpload(w.projectA.id, w.tl1.id, w.exp1.id, {
			fileSize: 100 * MiB,
		});

		const exp = await prisma.export.findUniqueOrThrow({
			where: { id: w.exp1.id },
			include: { media: true },
		});
		expect(exp.media).toMatchObject({ id: res.mediaId, status: "PENDING" });
		expect(fakes.s3).toEqual([
			{
				command: "CreateMultipartUploadCommand",
				input: expect.objectContaining({ Bucket: "postpin-test", Key: `${res.mediaId}/original` }),
			},
		]);
		expect(res.uploadId).toBe("upload-1");
		expect(res.partSize).toBe(32 * MiB);
		expect(res.parts.map((p) => p.partNumber)).toEqual([1, 2, 3, 4]);
		const url = new URL(res.parts[1]!.url);
		expect(url.pathname).toBe(`/postpin-test/${res.mediaId}/original`);
		expect(url.searchParams.get("partNumber")).toBe("2");
		expect(url.searchParams.get("uploadId")).toBe("upload-1");
		expect(url.searchParams.get("X-Amz-Signature")).toBeTruthy();
	});

	it("reuses media that is still pending", async () => {
		const exp = await exportWithMedia("PENDING");
		await signInApi(w.owner.user, w.org.id);
		const res = await controller.initUpload(w.projectA.id, w.tl1.id, exp.id, { fileSize: 1 });
		expect(res.mediaId).toBe(exp.mediaId);
		expect(res.parts).toHaveLength(1);
		expect(await prisma.media.count()).toBe(1);
	});

	it.each(["PROCESSING", "COMPLETED"] as const)("409 when media is %s", async (status) => {
		const exp = await exportWithMedia(status);
		await signInApi(w.owner.user, w.org.id);
		await expectHttpError(
			controller.initUpload(w.projectA.id, w.tl1.id, exp.id, { fileSize: 1 }),
			409,
		);
		expect(fakes.s3).toEqual([]);
	});

	it("reviewer gets the plugin role error", async () => {
		await signInAs(w, REVIEWER, { projectId: w.projectA.id });
		await expectPluginRoleError(
			controller.initUpload(w.projectA.id, w.tl1.id, w.exp1.id, { fileSize: 1 }),
		);
		expect(await prisma.media.count()).toBe(0);
	});

	it("member with a grant on another timeline gets 404", async () => {
		await signInAs(w, MEMBER, { timelineId: w.tl2.id });
		await expectHttpError(
			controller.initUpload(w.projectA.id, w.tl1.id, w.exp1.id, { fileSize: 1 }),
			404,
		);
	});

	it("404 when the export is not in the timeline of the path", async () => {
		await signInApi(w.owner.user, w.org.id);
		await expectHttpError(
			controller.initUpload(w.projectA.id, w.tl2.id, w.exp1.id, { fileSize: 1 }),
			404,
		);
		expect(await prisma.media.count()).toBe(0);
	});

	it("404 for an export of another org", async () => {
		await signInApi(w.owner.user, w.org.id);
		await expectHttpError(
			controller.initUpload(w.otherProject.id, w.otherTimeline.id, w.otherExport.id, {
				fileSize: 1,
			}),
			404,
		);
	});
});

// ─── completeUpload ─────────────────────────────────────────────────────────

describe("completeUpload", () => {
	// a 40 MiB file: 32 MiB and 8 MiB, in the order a plugin may send them
	const MiB = 1024 * 1024;
	const parts = [
		{ partNumber: 2, etag: '"b"' },
		{ partNumber: 1, etag: '"a"' },
	];
	/** An export whose upload of 40 MiB is reserved and fully in S3 */
	async function uploadedExport() {
		const exp = await exportWithMedia("PENDING");
		await prisma.mediaFile.updateMany({
			where: { originalOf: { id: exp.mediaId! } },
			data: { size: BigInt(40 * MiB) },
		});
		const bucket = fakeMultipart();
		bucket.put(1, 32 * MiB, '"a"');
		bucket.put(2, 8 * MiB, '"b"');
		return { exp, bucket };
	}

	it("completes the upload, stores the snapshot and queues processing", async () => {
		const { exp } = await uploadedExport();
		await signInAs(w, MEMBER, { timelineId: w.tl1.id });
		await controller.completeUpload(w.projectA.id, w.tl1.id, exp.id, {
			uploadId: "upload-1",
			parts,
			timelineSnapshot: snapshot,
		});

		// checks the parts, assembles them, measures the result
		expect(fakes.s3.map((c) => c.command)).toEqual([
			"ListPartsCommand",
			"CompleteMultipartUploadCommand",
			"HeadObjectCommand",
		]);
		expect(fakes.s3[1]!.input).toEqual(
			expect.objectContaining({
				Key: `${exp.mediaId}/original`,
				UploadId: "upload-1",
				MultipartUpload: {
					Parts: [
						{ PartNumber: 1, ETag: '"a"' },
						{ PartNumber: 2, ETag: '"b"' },
					],
				},
			}),
		);
		const saved = await prisma.export.findUniqueOrThrow({
			where: { id: exp.id },
			include: { media: true },
		});
		expect(saved.timelineSnapshot).toEqual(snapshot);
		expect(saved.media!.status).toBe("PROCESSING");

		expect(fakes.queue).toHaveLength(1);
		type Node = { name: string; data: unknown; children?: Node[] };
		const flow = fakes.queue[0]!.args[0] as Node & { opts: { jobId: string } };
		expect(fakes.queue[0]!.queue).toBe("flow");
		expect(flow.name).toBe("setMediaProcessingDone");
		expect(flow.opts.jobId).toBe(exp.mediaId);
		expect(flow.children!.map((c) => c.name)).toEqual(
			expect.arrayContaining(["probe", "thumbnail", "movieBarcode", "shotThumbnails"]),
		);
		// one transcode for all renditions, below the jobs that read its smallest proxy
		const all = (n: Node): Node[] => [n, ...(n.children ?? []).flatMap(all)];
		const transcodes = all(flow).filter((n) => n.name === "transcode");
		expect(transcodes).toHaveLength(1);
		expect((transcodes[0]!.data as { renditions: unknown[] }).renditions).toHaveLength(4);
	});

	it("a web upload's snapshot (PostPin Desktop) is refined and cut like one from the website", async () => {
		const { exp } = await uploadedExport();
		await signInAs(w, MEMBER, { timelineId: w.tl1.id });
		const webSnapshot = webUploadSnapshot({
			id: "tl",
			name: "Spot",
			fileName: "Spot.mov",
			timing: {
				frameRate: { fpsNumerator: 25, fpsDenominator: 1, dropFrame: false },
				startFrameIndex: 0,
				durationFrameCount: 100,
			},
			userSet: [],
			cutLevel: "medium",
		});
		await controller.completeUpload(w.projectA.id, w.tl1.id, exp.id, {
			uploadId: "upload-1",
			parts,
			timelineSnapshot: webSnapshot,
		});

		type Node = { name: string; children?: Node[] };
		const all = (n: Node): Node[] => [n, ...(n.children ?? []).flatMap(all)];
		const names = all(fakes.queue[0]!.args[0] as Node).map((n) => n.name);
		expect(names).toContain("sceneDetect");
	});

	it("413 for a part larger than reserved; nothing is queued", async () => {
		const { exp, bucket } = await uploadedExport();
		bucket.put(2, 9 * MiB, '"b"');
		await signInApi(w.owner.user, w.org.id);
		await expectHttpError(
			controller.completeUpload(w.projectA.id, w.tl1.id, exp.id, {
				uploadId: "upload-1",
				parts,
				timelineSnapshot: snapshot,
			}),
			413,
		);
		expect(fakes.queue).toEqual([]);
	});

	it("409 when S3 can't complete the upload; nothing is queued", async () => {
		const { exp } = await uploadedExport();
		const respond = fakes.s3Respond;
		fakes.s3Respond = (call) => {
			if (call.command === "CompleteMultipartUploadCommand") throw new Error("InvalidPart");
			return respond(call);
		};
		await signInApi(w.owner.user, w.org.id);
		await expectHttpError(
			controller.completeUpload(w.projectA.id, w.tl1.id, exp.id, {
				uploadId: "upload-1",
				parts,
				timelineSnapshot: snapshot,
			}),
			409,
		);
		expect(fakes.queue).toEqual([]);
		const saved = await prisma.export.findUniqueOrThrow({
			where: { id: exp.id },
			include: { media: true },
		});
		expect(saved.media!.status).toBe("PENDING");
		expect(saved.timelineSnapshot).toBeNull();
	});

	it("409 when media is already processing", async () => {
		const exp = await exportWithMedia("PROCESSING");
		await signInApi(w.owner.user, w.org.id);
		await expectHttpError(
			controller.completeUpload(w.projectA.id, w.tl1.id, exp.id, {
				uploadId: "u",
				parts,
				timelineSnapshot: snapshot,
			}),
			409,
		);
		expect(fakes.s3).toEqual([]);
	});

	it("404 when the export has no media yet", async () => {
		await signInApi(w.owner.user, w.org.id);
		await expectHttpError(
			controller.completeUpload(w.projectA.id, w.tl1.id, w.exp1.id, {
				uploadId: "u",
				parts,
				timelineSnapshot: snapshot,
			}),
			404,
		);
	});

	it("reviewer gets the plugin role error", async () => {
		const exp = await exportWithMedia("PENDING");
		await signInAs(w, REVIEWER, { timelineId: w.tl1.id });
		await expectPluginRoleError(
			controller.completeUpload(w.projectA.id, w.tl1.id, exp.id, {
				uploadId: "u",
				parts,
				timelineSnapshot: snapshot,
			}),
		);
		expect(fakes.s3).toEqual([]);
		expect(fakes.queue).toEqual([]);
	});
});

// ─── storage quota ──────────────────────────────────────────────────────────

describe("initUpload storage quota", () => {
	const init = (exportId: string, fileSize: number) =>
		controller.initUpload(w.projectA.id, w.tl1.id, exportId, { fileSize });

	it("reserves the file size on the original", async () => {
		await signInApi(w.owner.user, w.org.id);
		const res = await init(w.exp1.id, 42);
		const media = await prisma.media.findUniqueOrThrow({
			where: { id: res.mediaId },
			include: { original: true },
		});
		expect(media.original.size).toBe(42n);
	});

	it("413 when the organization is full, without creating media or an upload", async () => {
		await prisma.organization.update({ where: { id: w.org.id }, data: { storageQuota: 1000n } });
		await storedExport(w.tl2, { original: 900 });
		await signInApi(w.owner.user, w.org.id);

		const err = await expectHttpError(init(w.exp1.id, 200), 413);
		expect((err as Error).message).toMatch(/^Organization storage is full/);
		expect(await prisma.export.findUniqueOrThrow({ where: { id: w.exp1.id } })).toMatchObject({
			mediaId: null,
		});
		expect(fakes.s3).toEqual([]);

		await expect(init(w.exp1.id, 100)).resolves.toMatchObject({ uploadId: "upload-1" });
	});

	it("413 when the uploader is full, counting other organizations", async () => {
		const member = await signInAs(w, MEMBER, { timelineId: w.tl1.id });
		await prisma.user.update({ where: { id: member.user.id }, data: { storageQuota: 100n } });
		await f.createMember(w.other, MEMBER, member.user);
		await storedExport(w.otherTimeline, { original: 60, uploadedBy: member.user });
		const { id } = await controller.createExport(w.projectA.id, w.tl1.id, {
			nleTimelineId: null,
			nleProjectId: null,
		});

		const err = await expectHttpError(init(id, 50), 413);
		expect((err as Error).message).toMatch(/^Your storage is full/);
	});

	it("charges the export's creator, not whoever retries the upload", async () => {
		const creator = await f.createMember(w.org, MEMBER);
		await prisma.user.update({ where: { id: creator.user.id }, data: { storageQuota: 10n } });
		await prisma.export.update({
			where: { id: w.exp1.id },
			data: { uploadedById: creator.user.id },
		});
		await signInApi(w.owner.user, w.org.id);
		await expectHttpError(init(w.exp1.id, 11), 413);
	});

	it("a retry doesn't count its own reservation twice", async () => {
		await prisma.organization.update({ where: { id: w.org.id }, data: { storageQuota: 1000n } });
		await signInApi(w.owner.user, w.org.id);
		const first = await init(w.exp1.id, 800);
		const second = await init(w.exp1.id, 700);
		expect(second.mediaId).toBe(first.mediaId);
		const media = await prisma.media.findUniqueOrThrow({
			where: { id: first.mediaId },
			include: { original: true },
		});
		expect(media.original.size).toBe(700n);
	});

	it("409 for uploaded media comes before the quota check", async () => {
		await prisma.organization.update({ where: { id: w.org.id }, data: { storageQuota: 1n } });
		const exp = await exportWithMedia("COMPLETED");
		await signInApi(w.owner.user, w.org.id);
		await expectHttpError(init(exp.id, 100), 409);
	});
});

// ─── abortUpload ────────────────────────────────────────────────────────────

describe("abortUpload", () => {
	it("aborts the multipart upload in S3", async () => {
		const exp = await exportWithMedia("PENDING");
		await signInAs(w, MEMBER, { projectId: w.projectA.id });
		await prisma.mediaFile.update({
			where: {
				id: (await prisma.media.findUniqueOrThrow({ where: { id: exp.mediaId! } })).originalId,
			},
			data: { size: 500n },
		});
		await controller.abortUpload(w.projectA.id, w.tl1.id, exp.id, { uploadId: "upload-1" });
		// frees the reservation from initUpload
		const media = await prisma.media.findUniqueOrThrow({
			where: { id: exp.mediaId! },
			include: { original: true },
		});
		expect(media.original.size).toBe(0n);
		expect(fakes.s3).toEqual([
			{
				command: "AbortMultipartUploadCommand",
				input: expect.objectContaining({ Key: `${exp.mediaId}/original`, UploadId: "upload-1" }),
			},
		]);
	});

	it("409 once processing has started", async () => {
		const exp = await exportWithMedia("PROCESSING");
		await signInApi(w.owner.user, w.org.id);
		await expectHttpError(
			controller.abortUpload(w.projectA.id, w.tl1.id, exp.id, { uploadId: "u" }),
			409,
		);
		expect(s3Commands()).toEqual([]);
	});

	it("404 for another org's export", async () => {
		await signInApi(w.owner.user, w.org.id);
		await expectHttpError(
			controller.abortUpload(w.otherProject.id, w.otherTimeline.id, w.otherExport.id, {
				uploadId: "u",
			}),
			404,
		);
	});

	it("reviewer gets the plugin role error", async () => {
		const exp = await exportWithMedia("PENDING");
		await signInAs(w, REVIEWER, { projectId: w.projectA.id });
		await expectPluginRoleError(
			controller.abortUpload(w.projectA.id, w.tl1.id, exp.id, { uploadId: "u" }),
		);
		expect(s3Commands()).toEqual([]);
	});
});

// ─── reportUploadProgress ───────────────────────────────────────────────────

describe("reportUploadProgress", () => {
	const report = {
		source: "Premiere Pro",
		original: { uploadedBytes: 10 * MiB, totalBytes: 40 * MiB },
		proxies: { encoded: 0.5, uploadedBytes: 0, totalBytes: 0 },
		bytesPerSecond: 5 * MiB,
	};
	/** An export whose upload of 40 MiB is reserved */
	async function uploadingExport() {
		const exp = await exportWithMedia("PENDING");
		await prisma.mediaFile.updateMany({
			where: { originalOf: { id: exp.mediaId! } },
			data: { size: BigInt(40 * MiB) },
		});
		return exp;
	}
	const stored = (exp: { mediaId: string | null }) =>
		prisma.media.findUniqueOrThrow({
			where: { id: exp.mediaId! },
			select: { uploadProgress: true, uploadProgressAt: true },
		});

	it("stores the report with its time, and the next one replaces it", async () => {
		const exp = await uploadingExport();
		await signInAs(w, MEMBER, { timelineId: w.tl1.id });
		await controller.reportUploadProgress(w.projectA.id, w.tl1.id, exp.id, report);
		const first = await stored(exp);
		expect(first.uploadProgress).toEqual(report);
		expect(first.uploadProgressAt).toBeInstanceOf(Date);

		const next = { ...report, original: { uploadedBytes: 20 * MiB, totalBytes: 40 * MiB } };
		await controller.reportUploadProgress(w.projectA.id, w.tl1.id, exp.id, next);
		expect((await stored(exp)).uploadProgress).toEqual(next);
	});

	it("keeps numbers in range and drops what it doesn't know", async () => {
		const exp = await uploadingExport();
		await signInAs(w, OWNER);
		await controller.reportUploadProgress(w.projectA.id, w.tl1.id, exp.id, {
			original: { uploadedBytes: 50 * MiB, totalBytes: 40 * MiB },
			bytesPerSecond: -1,
			secret: "x",
		} as never);
		expect((await stored(exp)).uploadProgress).toEqual({
			original: { uploadedBytes: 40 * MiB, totalBytes: 40 * MiB },
		});
	});

	it("ignores a report after complete-upload claimed the media", async () => {
		const exp = await exportWithMedia("PROCESSING");
		await signInAs(w, OWNER);
		await controller.reportUploadProgress(w.projectA.id, w.tl1.id, exp.id, report);
		expect(await stored(exp)).toEqual({ uploadProgress: null, uploadProgressAt: null });
	});

	it("ignores a report for a late original: the export shows no upload then", async () => {
		const exp = await exportWithMedia("PROCESSING");
		await prisma.media.update({ where: { id: exp.mediaId! }, data: { originalPending: true } });
		await prisma.mediaFile.updateMany({
			where: { originalOf: { id: exp.mediaId! } },
			data: { size: BigInt(40 * MiB) },
		});
		await signInAs(w, OWNER);
		await controller.reportUploadProgress(w.projectA.id, w.tl1.id, exp.id, report);
		expect(await stored(exp)).toEqual({ uploadProgress: null, uploadProgressAt: null });
	});

	it("complete-upload clears the report", async () => {
		const exp = await uploadingExport();
		const bucket = fakeMultipart();
		bucket.put(1, 32 * MiB, '"a"');
		bucket.put(2, 8 * MiB, '"b"');
		await signInAs(w, OWNER);
		await controller.reportUploadProgress(w.projectA.id, w.tl1.id, exp.id, report);
		await controller.completeUpload(w.projectA.id, w.tl1.id, exp.id, {
			uploadId: "upload-1",
			parts: [
				{ partNumber: 1, etag: '"a"' },
				{ partNumber: 2, etag: '"b"' },
			],
			timelineSnapshot: snapshot,
		});
		expect(await stored(exp)).toEqual({ uploadProgress: null, uploadProgressAt: null });
	});

	it("abort-upload clears the report, and one still on its way doesn't bring it back", async () => {
		const exp = await uploadingExport();
		await signInAs(w, OWNER);
		await controller.reportUploadProgress(w.projectA.id, w.tl1.id, exp.id, report);
		await controller.abortUpload(w.projectA.id, w.tl1.id, exp.id, { uploadId: "upload-1" });
		expect(await stored(exp)).toEqual({ uploadProgress: null, uploadProgressAt: null });

		await controller.reportUploadProgress(w.projectA.id, w.tl1.id, exp.id, report);
		expect(await stored(exp)).toEqual({ uploadProgress: null, uploadProgressAt: null });
	});

	it("404 for an export without media", async () => {
		await signInAs(w, OWNER);
		await expectHttpError(
			controller.reportUploadProgress(w.projectA.id, w.tl1.id, w.exp1.id, report),
			404,
		);
	});

	it("404 for another org's export", async () => {
		await signInApi(w.owner.user, w.org.id);
		await expectHttpError(
			controller.reportUploadProgress(
				w.otherProject.id,
				w.otherTimeline.id,
				w.otherExport.id,
				report,
			),
			404,
		);
	});

	it("reviewer gets the plugin role error", async () => {
		const exp = await uploadingExport();
		await signInAs(w, REVIEWER, { projectId: w.projectA.id });
		await expectPluginRoleError(
			controller.reportUploadProgress(w.projectA.id, w.tl1.id, exp.id, report),
		);
		expect(await stored(exp)).toEqual({ uploadProgress: null, uploadProgressAt: null });
	});
});

// ─── proxies uploaded by the plugin ─────────────────────────────────────────

describe("proxy uploads", () => {
	const r1080 = { width: 1920, height: 1080, bitRate: 8_000_000 };
	const r480 = { width: 854, height: 480, bitRate: 1_200_000 };
	const hls = {
		init: { offset: 0, length: 100 },
		segments: [
			{ duration: 2, offset: 100, length: 400 },
			{ duration: 1.5, offset: 500, length: 500 },
		],
	};
	const parts = [{ partNumber: 1, etag: '"a"' }];

	const ORIGINAL_SIZE = 5000;

	/**
	 * S3: upload ids per key, the original's one part is in S3 complete, and every stored proxy is
	 * `proxySize` bytes long (the playlist below ends at 1000)
	 */
	function s3WithProxies({
		proxySize = 1000,
		failProxyComplete = false,
	}: { proxySize?: number; failProxyComplete?: boolean } = {}) {
		fakes.s3Respond = (call) => {
			const original = String(call.input.Key).endsWith("/original");
			switch (call.command) {
				case "CreateMultipartUploadCommand":
					return { UploadId: `up-${call.input.Key}` };
				case "ListPartsCommand":
					return { Parts: [{ PartNumber: 1, ETag: '"a"', Size: ORIGINAL_SIZE }] };
				case "CompleteMultipartUploadCommand":
					if (!original && failProxyComplete) throw new Error("InvalidPart");
					return {};
				case "HeadObjectCommand":
					return { ContentLength: original ? ORIGINAL_SIZE : proxySize };
				case "ListMultipartUploadsCommand":
					return { Uploads: unfinished };
				default:
					return {};
			}
		};
	}
	/** Unfinished uploads S3 lists, see dropProxies */
	let unfinished: { Key: string; UploadId: string }[] = [];

	async function init(
		proxies = [
			{ ...r1080, fileSize: 1000 },
			{ ...r480, fileSize: 1000 },
		],
	) {
		await signInApi(w.owner.user, w.org.id);
		return controller.initUpload(w.projectA.id, w.tl1.id, w.exp1.id, {
			fileSize: ORIGINAL_SIZE,
			proxies,
		});
	}

	async function complete(res: Awaited<ReturnType<typeof init>>, overrides: object = {}) {
		return controller.completeUpload(w.projectA.id, w.tl1.id, w.exp1.id, {
			uploadId: res.uploadId,
			parts,
			timelineSnapshot: snapshot,
			proxies: res.proxies!.map((p) => ({
				proxyId: p.proxyId,
				uploadId: p.uploadId,
				parts,
				hls,
				hasAudio: true,
				...overrides,
			})),
		});
	}

	const proxyRows = (mediaId: string) =>
		prisma.mediaFile.findMany({ where: { proxyOfId: mediaId }, orderBy: { height: "desc" } });
	const transcodes = () => {
		type Node = { name: string; children?: Node[] };
		const all = (n: Node): Node[] => [n, ...(n.children ?? []).flatMap(all)];
		return all(fakes.queue[0]!.args[0] as Node).filter((n) => n.name === "transcode");
	};

	beforeEach(() => {
		unfinished = [];
		s3WithProxies();
	});

	it("init creates a pending proxy row and a multipart upload per proxy, in request order", async () => {
		const res = await init();
		const rows = await proxyRows(res.mediaId);
		expect(rows.map((r) => [r.width, r.height, r.bitrate, r.status, r.size])).toEqual([
			[1920, 1080, 8_000_000, "PENDING", 1000n],
			[854, 480, 1_200_000, "PENDING", 1000n],
		]);
		expect(res.proxies!.map((p) => [p.proxyId, p.height, p.uploadId])).toEqual([
			[rows[0]!.id, 1080, `up-${res.mediaId}/proxy-${rows[0]!.id}`],
			[rows[1]!.id, 480, `up-${res.mediaId}/proxy-${rows[1]!.id}`],
		]);
		expect(new URL(res.proxies![0]!.parts[0]!.url).pathname).toBe(
			`/postpin-test/${res.mediaId}/proxy-${rows[0]!.id}`,
		);
	});

	it("422 for proxies when the organization has the server encode, without creating media", async () => {
		await prisma.organization.update({
			where: { id: w.org.id },
			data: { clientTranscode: "DISABLED" },
		});
		await expectHttpError(init(), 422);
		expect(await prisma.mediaFile.count({ where: { proxyOfId: { not: null } } })).toBe(0);
	});

	it("drops the proxies at complete when the organization switched to the server meanwhile", async () => {
		const res = await init();
		await prisma.organization.update({
			where: { id: w.org.id },
			data: { clientTranscode: "DISABLED" },
		});
		expect(await complete(res)).toEqual({ transcodedBy: "server" });
		expect(transcodes()).toHaveLength(1);
	});

	it("init without proxies returns none", async () => {
		await signInApi(w.owner.user, w.org.id);
		const res = await controller.initUpload(w.projectA.id, w.tl1.id, w.exp1.id, { fileSize: 1 });
		expect(res).not.toHaveProperty("proxies");
	});

	it("a retried init replaces the proxies of the attempt before", async () => {
		const first = await init();
		const second = await init([{ ...r480, fileSize: 2000 }]);
		const rows = await proxyRows(second.mediaId);
		expect(rows.map((r) => [r.height, r.size])).toEqual([[480, 2000n]]);
		expect(rows[0]!.id).not.toBe(first.proxies![1]!.proxyId);
	});

	it("init counts the proxies into the storage quota", async () => {
		await prisma.organization.update({ where: { id: w.org.id }, data: { storageQuota: 6000n } });
		await expectHttpError(init(), 413);
		expect(await prisma.mediaFile.count({ where: { proxyOfId: { not: null } } })).toBe(0);
	});

	it.each([
		["an unknown rendition", [{ width: 2560, height: 1440, bitRate: 12_000_000, fileSize: 1 }]],
		["a changed bitrate", [{ ...r1080, bitRate: 9_000_000, fileSize: 1 }]],
		[
			"a rendition twice",
			[
				{ ...r480, fileSize: 1 },
				{ ...r480, fileSize: 1 },
			],
		],
		["an invalid fileSize", [{ ...r480, fileSize: 0 }]],
	])("422 for %s, before touching anything", async (_name, proxies) => {
		await expectHttpError(init(proxies), 422);
		expect(fakes.s3).toEqual([]);
		expect(await prisma.media.count()).toBe(0);
	});

	it("422 for proxies when the server encodes itself", async () => {
		fakes.transcodeMode = "server";
		const err = await expectHttpError(init(), 422);
		expect(err.message).toContain("encodes the review proxies itself");
	});

	it("complete accepts the proxies: completed with playlist and size, no transcode job", async () => {
		const res = await init();
		await expect(complete(res)).resolves.toEqual({ transcodedBy: "plugin" });

		const rows = await proxyRows(res.mediaId);
		expect(rows.map((r) => r.status)).toEqual(["COMPLETED", "COMPLETED"]);
		expect(rows[0]).toMatchObject({
			hls,
			size: 1000n,
			duration: 3.5,
			codecs: "avc1.64002a,mp4a.40.2",
			audioCodec: "aac",
			videoCodec: "h264",
			contentType: "video/mp4",
		});
		expect(transcodes()).toEqual([]);
		const completed = fakes.s3.filter((c) => c.command === "CompleteMultipartUploadCommand");
		expect(completed.map((c) => c.input.Key)).toEqual([
			`${res.mediaId}/original`,
			...rows.map((r) => `${res.mediaId}/proxy-${r.id}`),
		]);
	});

	it("stores no audio codec for proxies without audio", async () => {
		const res = await init();
		await complete(res, { hasAudio: false });
		const rows = await proxyRows(res.mediaId);
		expect(rows.map((r) => [r.codecs, r.audioCodec])).toEqual([
			["avc1.64002a", null],
			["avc1.64002a", null],
		]);
	});

	async function expectServerFallback(res: Awaited<ReturnType<typeof init>>) {
		expect(await proxyRows(res.mediaId)).toEqual([]);
		expect(transcodes()).toHaveLength(1);
		const media = await prisma.media.findUniqueOrThrow({ where: { id: res.mediaId } });
		expect(media.status).toBe("PROCESSING");
	}

	it("drops the proxies and lets the server encode when a playlist doesn't match the file", async () => {
		vi.spyOn(console, "warn").mockImplementation(() => {});
		const res = await init();
		s3WithProxies({ proxySize: 999 });
		await expect(complete(res)).resolves.toEqual({ transcodedBy: "server" });
		await expectServerFallback(res);
		// what was stored of them is deleted
		const deleted = fakes.s3.filter((c) => c.command === "DeleteObjectCommand");
		expect(deleted).toHaveLength(2);
	});

	it("falls back to the server for a malformed playlist", async () => {
		vi.spyOn(console, "warn").mockImplementation(() => {});
		const res = await init();
		await expect(complete(res, { hls: { init: hls.init, segments: "nope" } })).resolves.toEqual({
			transcodedBy: "server",
		});
		await expectServerFallback(res);
	});

	it("falls back to the server when not every proxy of init-upload comes back", async () => {
		vi.spyOn(console, "warn").mockImplementation(() => {});
		const res = await init();
		await expect(
			controller.completeUpload(w.projectA.id, w.tl1.id, w.exp1.id, {
				uploadId: res.uploadId,
				parts,
				timelineSnapshot: snapshot,
				proxies: [{ proxyId: res.proxies![0]!.proxyId, uploadId: "u", parts, hls, hasAudio: true }],
			}),
		).resolves.toEqual({ transcodedBy: "server" });
		await expectServerFallback(res);
	});

	it("falls back to the server when S3 can't complete a proxy, and aborts its upload", async () => {
		vi.spyOn(console, "warn").mockImplementation(() => {});
		const res = await init();
		s3WithProxies({ failProxyComplete: true });
		await expect(complete(res)).resolves.toEqual({ transcodedBy: "server" });
		await expectServerFallback(res);
		const aborted = fakes.s3.filter((c) => c.command === "AbortMultipartUploadCommand");
		expect(aborted.map((c) => c.input.UploadId)).toEqual(res.proxies!.map((p) => p.uploadId));
	});

	it("complete without proxies drops the ones init created, the server encodes", async () => {
		const res = await init();
		await expect(
			controller.completeUpload(w.projectA.id, w.tl1.id, w.exp1.id, {
				uploadId: res.uploadId,
				parts,
				timelineSnapshot: snapshot,
			}),
		).resolves.toEqual({ transcodedBy: "server" });
		await expectServerFallback(res);
	});

	it("falls back to the server when it switched to server mode after init", async () => {
		vi.spyOn(console, "warn").mockImplementation(() => {});
		const res = await init();
		fakes.transcodeMode = "server";
		await expect(complete(res)).resolves.toEqual({ transcodedBy: "server" });
		await expectServerFallback(res);
	});

	it("abort aborts the proxies' uploads and deletes their rows", async () => {
		const res = await init();
		fakes.s3.length = 0;
		await controller.abortUpload(w.projectA.id, w.tl1.id, w.exp1.id, {
			uploadId: res.uploadId,
			proxies: res.proxies!.map(({ proxyId, uploadId }) => ({ proxyId, uploadId })),
		});
		expect(await proxyRows(res.mediaId)).toEqual([]);
		const aborted = fakes.s3.filter((c) => c.command === "AbortMultipartUploadCommand");
		expect(aborted.map((c) => c.input.UploadId).sort()).toEqual(
			[res.uploadId, ...res.proxies!.map((p) => p.uploadId)].sort(),
		);
	});

	describe("proxies first", () => {
		const original = {
			width: 1920,
			height: 1080,
			rotation: 0,
			duration: 3.5,
			timing: { fps: 25, timecode: "10:00:00:00", frameCount: 88, durationSeconds: 3.5 },
		};
		const uploaded = (res: Awaited<ReturnType<typeof init>>) =>
			res.proxies!.map((p) => ({
				proxyId: p.proxyId,
				uploadId: p.uploadId,
				parts,
				hls,
				hasAudio: true,
			}));
		const completeProxies = (res: Awaited<ReturnType<typeof init>>, cutLevel = "none" as const) =>
			controller.completeProxies(w.projectA.id, w.tl1.id, w.exp1.id, {
				proxies: uploaded(res),
				fileName: "Spot.mov",
				original,
				cutLevel,
			});
		const media = (id: string) =>
			prisma.media.findUniqueOrThrow({ where: { id }, include: { original: true } });

		it("starts the review on the proxies, timed by the client, before the original", async () => {
			const res = await init();
			await completeProxies(res);

			const m = await media(res.mediaId);
			expect(m.status).toBe("PROCESSING");
			expect(m.originalPending).toBe(true);
			expect(m.original).toMatchObject({ width: 1920, height: 1080, rotation: 0, frameRate: 25 });
			expect((await proxyRows(res.mediaId)).map((r) => r.status)).toEqual([
				"COMPLETED",
				"COMPLETED",
			]);
			// only the proxies were assembled
			const completed = fakes.s3.filter((c) => c.command === "CompleteMultipartUploadCommand");
			expect(completed.map((c) => String(c.input.Key))).not.toContain(`${res.mediaId}/original`);

			const exp = await prisma.export.findUniqueOrThrow({ where: { id: w.exp1.id } });
			const snap = exp.timelineSnapshot as unknown as TimelineSnapshot & {
				metadata: { source: string };
			};
			expect(snap.metadata.source).toBe("web-upload");
			expect(snap.frameRate).toEqual({ fpsNumerator: 25, fpsDenominator: 1, dropFrame: false });
			expect(snap.startFrameIndex).toBe(10 * 60 * 60 * 25);
			expect(snap.durationFrameCount).toBe(88);
			expect(transcodes()).toEqual([]);
		});

		it("complete-upload adds the original afterwards and probes only it", async () => {
			const res = await init();
			await completeProxies(res);
			fakes.queue.length = 0;

			await expect(
				controller.completeUpload(w.projectA.id, w.tl1.id, w.exp1.id, {
					uploadId: res.uploadId,
					parts,
					timelineSnapshot: snapshot,
				}),
			).resolves.toEqual({ transcodedBy: "plugin" });

			const m = await media(res.mediaId);
			expect(m.originalPending).toBe(false);
			expect(m.reservedUntil).toBeNull();
			expect(m.status).toBe("PROCESSING");
			// the client's snapshot stays
			const exp = await prisma.export.findUniqueOrThrow({ where: { id: w.exp1.id } });
			expect(exp.timelineSnapshot).not.toEqual(snapshot);
			expect(fakes.queue.map((q) => [q.queue, q.args[0], q.args[1]])).toEqual([
				["media-light", "probe", { mediaId: res.mediaId, late: true }],
			]);
		});

		it("the original can be resumed, aborted and started again after its proxies", async () => {
			const res = await init();
			await completeProxies(res);

			const resumed = await controller.resumeUpload(w.projectA.id, w.tl1.id, w.exp1.id, {
				uploadId: res.uploadId,
			});
			expect(resumed.uploaded).toEqual([{ partNumber: 1, etag: '"a"' }]);

			await controller.abortUpload(w.projectA.id, w.tl1.id, w.exp1.id, {
				uploadId: res.uploadId,
			});
			// the review keeps its proxies
			expect((await proxyRows(res.mediaId)).map((r) => r.status)).toEqual([
				"COMPLETED",
				"COMPLETED",
			]);
			expect((await media(res.mediaId)).original.size).toBe(0n);

			const again = await controller.initUpload(w.projectA.id, w.tl1.id, w.exp1.id, {
				fileSize: ORIGINAL_SIZE,
			});
			expect(again.mediaId).toBe(res.mediaId);
			expect(again).not.toHaveProperty("proxies");
			await expectHttpError(init(), 409);
		});

		it("422 and an unfinished upload again when the proxies don't check out", async () => {
			s3WithProxies({ proxySize: 999 });
			const res = await init();
			await expectHttpError(completeProxies(res), 422);
			const m = await media(res.mediaId);
			expect([m.status, m.originalPending]).toEqual(["PENDING", false]);
			expect(await proxyRows(res.mediaId)).toEqual([]);
			// the usual complete: the server encodes
			expect(
				await controller.completeUpload(w.projectA.id, w.tl1.id, w.exp1.id, {
					uploadId: res.uploadId,
					parts,
					timelineSnapshot: snapshot,
				}),
			).toEqual({ transcodedBy: "server" });
		});

		it("409 for a second complete-proxies", async () => {
			const res = await init();
			await completeProxies(res);
			await expectHttpError(completeProxies(res), 409);
		});

		it("queues the cut detection for a cut level", async () => {
			const res = await init();
			await completeProxies(res, "medium" as "none");
			type Node = { name: string; children?: Node[] };
			const all = (n: Node): Node[] => [n, ...(n.children ?? []).flatMap(all)];
			const names = all(fakes.queue[0]!.args[0] as Node).map((n) => n.name);
			expect(names).toContain("sceneDetect");
			expect(names).toContain("verifyProxies");
		});

		it("resumes a proxy's upload by its id", async () => {
			const res = await init();
			const proxy = res.proxies![1]!;
			const resumed = await controller.resumeUpload(w.projectA.id, w.tl1.id, w.exp1.id, {
				uploadId: proxy.uploadId,
				proxyId: proxy.proxyId,
			});
			// the fake lists one part of 5000 bytes, not the 1000 the proxy has: uploaded again
			expect(resumed.uploaded).toEqual([]);
			expect(resumed.parts.map((p) => new URL(p.url).pathname)).toEqual([
				`/postpin-test/${res.mediaId}/proxy-${proxy.proxyId}`,
			]);
			await expectHttpError(
				controller.resumeUpload(w.projectA.id, w.tl1.id, w.exp1.id, {
					uploadId: proxy.uploadId,
					proxyId: "nope",
				}),
				404,
			);
		});

		it("an abandoned original stops counting against the quota once its reservation ends", async () => {
			const res = await init();
			await completeProxies(res);
			const { getOrgUsage } = await import("#lib/server/storage-usage.ts");
			expect(await getOrgUsage(w.org.id)).toBe(BigInt(ORIGINAL_SIZE + 2000));
			await prisma.media.update({
				where: { id: res.mediaId },
				data: { reservedUntil: new Date(Date.now() - 1000) },
			});
			expect(await getOrgUsage(w.org.id)).toBe(2000n);
		});
	});
});

describe("2160p proxy uploads", () => {
	it("stores level 5.2 codecs for a 2160p proxy", async () => {
		const hls = {
			init: { offset: 0, length: 10 },
			segments: [{ duration: 2, offset: 10, length: 90 }],
		};
		// a 1-byte original in one part, a 100-byte proxy
		fakes.s3Respond = (call) => {
			const original = String(call.input.Key).endsWith("/original");
			if (call.command === "CreateMultipartUploadCommand") return { UploadId: "u" };
			if (call.command === "ListPartsCommand")
				return { Parts: [{ PartNumber: 1, ETag: '"a"', Size: 1 }] };
			if (call.command === "HeadObjectCommand") return { ContentLength: original ? 1 : 100 };
			return {};
		};
		await signInApi(w.owner.user, w.org.id);
		const res = await controller.initUpload(w.projectA.id, w.tl1.id, w.exp1.id, {
			fileSize: 1,
			proxies: [{ width: 3840, height: 2160, bitRate: 20_000_000, fileSize: 100 }],
		});
		await controller.completeUpload(w.projectA.id, w.tl1.id, w.exp1.id, {
			uploadId: "u",
			parts: [{ partNumber: 1, etag: '"a"' }],
			timelineSnapshot: snapshot,
			proxies: [
				{ proxyId: res.proxies![0]!.proxyId, uploadId: "u", parts: [], hls, hasAudio: true },
			],
		});
		const proxy = await prisma.mediaFile.findUniqueOrThrow({
			where: { id: res.proxies![0]!.proxyId },
		});
		expect(proxy.codecs).toBe("avc1.640034,mp4a.40.2");
	});
});

// ─── proxies requested after the original started uploading ────────────────

describe("initProxyUploads", () => {
	const r720 = { width: 1280, height: 720, bitRate: 3_500_000 };
	const r480 = { width: 854, height: 480, bitRate: 1_200_000 };
	const hls = {
		init: { offset: 0, length: 100 },
		segments: [{ duration: 2, offset: 100, length: 900 }],
	};
	const parts = [{ partNumber: 1, etag: '"a"' }];
	let unfinished: { Key: string; UploadId: string }[] = [];

	beforeEach(() => {
		unfinished = [];
		fakes.s3Respond = (call) => {
			const original = String(call.input.Key).endsWith("/original");
			switch (call.command) {
				case "CreateMultipartUploadCommand":
					return { UploadId: `up-${call.input.Key}` };
				case "ListPartsCommand":
					return { Parts: [{ PartNumber: 1, ETag: '"a"', Size: 5000 }] };
				case "HeadObjectCommand":
					return { ContentLength: original ? 5000 : 1000 };
				case "ListMultipartUploadsCommand":
					return { Uploads: unfinished };
				default:
					return {};
			}
		};
	});

	/** init-upload for the original alone, like a plugin that still encodes */
	async function startOriginal() {
		await signInApi(w.owner.user, w.org.id);
		return controller.initUpload(w.projectA.id, w.tl1.id, w.exp1.id, { fileSize: 5000 });
	}
	const requestProxies = (
		proxies = [
			{ ...r720, fileSize: 1000 },
			{ ...r480, fileSize: 1000 },
		],
	) => controller.initProxyUploads(w.projectA.id, w.tl1.id, w.exp1.id, { proxies });

	it("adds the proxies' uploads to a started upload, and complete-upload accepts them", async () => {
		const original = await startOriginal();
		const { proxies } = await requestProxies();
		expect(proxies.map((p) => [p.height, p.uploadId])).toEqual([
			[720, `up-${original.mediaId}/proxy-${proxies[0]!.proxyId}`],
			[480, `up-${original.mediaId}/proxy-${proxies[1]!.proxyId}`],
		]);
		await expect(
			controller.completeUpload(w.projectA.id, w.tl1.id, w.exp1.id, {
				uploadId: original.uploadId,
				parts,
				timelineSnapshot: snapshot,
				proxies: proxies.map((p) => ({
					proxyId: p.proxyId,
					uploadId: p.uploadId,
					parts,
					hls,
					hasAudio: true,
				})),
			}),
		).resolves.toEqual({ transcodedBy: "plugin" });
		const rows = await prisma.mediaFile.findMany({ where: { proxyOfId: original.mediaId } });
		expect(rows.map((r) => r.status)).toEqual(["COMPLETED", "COMPLETED"]);
	});

	it("a second call replaces the first one's proxies", async () => {
		const original = await startOriginal();
		await requestProxies();
		const { proxies } = await requestProxies([{ ...r480, fileSize: 2000 }]);
		const rows = await prisma.mediaFile.findMany({ where: { proxyOfId: original.mediaId } });
		expect(rows.map((r) => [r.id, r.height, r.size])).toEqual([[proxies[0]!.proxyId, 480, 2000n]]);
	});

	it("counts the original and the proxies against the quota", async () => {
		await startOriginal();
		await prisma.organization.update({ where: { id: w.org.id }, data: { storageQuota: 6500n } });
		await expectHttpError(requestProxies(), 413);
		await expect(requestProxies([{ ...r480, fileSize: 1000 }])).resolves.toBeDefined();
	});

	it("409 once the upload was cancelled or the media processes", async () => {
		const original = await startOriginal();
		await controller.abortUpload(w.projectA.id, w.tl1.id, w.exp1.id, {
			uploadId: original.uploadId,
		});
		await expectHttpError(requestProxies(), 409);
		await prisma.media.update({ where: { id: original.mediaId }, data: { status: "PROCESSING" } });
		await expectHttpError(requestProxies(), 409);
	});

	it("422 for no proxies, or when the server encodes itself", async () => {
		await startOriginal();
		await expectHttpError(requestProxies([]), 422);
		fakes.transcodeMode = "server";
		await expectHttpError(requestProxies(), 422);
	});

	it("404 without init-upload", async () => {
		await signInApi(w.owner.user, w.org.id);
		await expectHttpError(requestProxies(), 404);
	});

	it("complete-upload without them aborts the proxies' unfinished uploads it wasn't told about", async () => {
		const original = await startOriginal();
		const { proxies } = await requestProxies();
		// the plugin gave up on the proxies; S3 still has their parts
		unfinished = proxies.map((p) => ({
			Key: `${original.mediaId}/proxy-${p.proxyId}`,
			UploadId: p.uploadId,
		}));
		await expect(
			controller.completeUpload(w.projectA.id, w.tl1.id, w.exp1.id, {
				uploadId: original.uploadId,
				parts,
				timelineSnapshot: snapshot,
			}),
		).resolves.toEqual({ transcodedBy: "server" });
		const aborted = fakes.s3.filter((c) => c.command === "AbortMultipartUploadCommand");
		expect(aborted.map((c) => c.input.UploadId).sort()).toEqual(
			proxies.map((p) => p.uploadId).sort(),
		);
		expect(await prisma.mediaFile.count({ where: { proxyOfId: original.mediaId } })).toBe(0);
	});
});
