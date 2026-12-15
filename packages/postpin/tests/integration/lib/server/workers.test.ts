import { beforeEach, describe, expect, it } from "vitest";
import { Persona } from "../../../helpers/persona.ts";
import {
	eligibleWorkersWhere,
	ORG_PREFERENCE_MS,
	WORKER_PROTOCOL,
	type WorkerHello,
} from "@postpin-io/shared/processing";
import {
	authenticateWorker,
	completeStep,
	createWorkerKey,
	desktopWorkerOrganizations,
	failStep,
	hello,
	listWorkers,
	poll,
	startStep,
	stepSource,
	stepUploadUrl,
	type WorkerPrincipal,
} from "../../../../src/lib/server/workers.ts";
import { prisma } from "../../../helpers/db.ts";
import * as f from "../../../helpers/factories.ts";
import { expectStatus } from "../../../helpers/expect.ts";

const STEPS = ["transcode", "probe", "thumbnail"];

const helloBody = (workerId: string, extra: Partial<WorkerHello> = {}): WorkerHello => ({
	workerId,
	name: "rig",
	version: "1.0.0",
	protocol: WORKER_PROTOCOL,
	platform: "linux-x64",
	steps: STEPS,
	encoders: ["libx264"],
	concurrency: 2,
	...extra,
});

let org: Awaited<ReturnType<typeof f.createOrg>>;
let other: Awaited<ReturnType<typeof f.createOrg>>;
let owner: Awaited<ReturnType<typeof f.createMember>>;

beforeEach(async () => {
	org = await f.createOrg();
	other = await f.createOrg();
	owner = await f.createMember(org, Persona.OWNER);
});

/** A key worker that said hello */
async function keyWorker(organizationId: string | null, workerId: string) {
	const { secret } = await createWorkerKey({
		name: "k",
		organizationId,
		createdById: owner.user.id,
	});
	const principal = await authenticateWorker(`Bearer ${secret}`, {} as App.Locals);
	await hello(principal, helloBody(workerId));
	return principal;
}

/** A media of `organization` waiting for a worker, with a pending probe step */
async function pendingTask(organization: { id: string }, pendingSince = new Date(0)) {
	const project = await f.createProject(organization);
	const timeline = await f.createTimeline(project);
	const exp = await f.createExport(timeline, { media: true });
	const task = await prisma.processingTask.create({
		data: {
			mediaId: exp.mediaId!,
			organizationId: organization.id,
			status: "PENDING",
			pendingSince,
			steps: {
				create: {
					name: "probe",
					jobKey: `light:${exp.mediaId}`,
					input: { input: { source: { kind: "original" } }, outputs: [], serverOnly: 1 },
					outputs: [`${exp.mediaId}/thumbnail`],
				},
			},
		},
		include: { steps: true },
	});
	return { task, step: task.steps[0]!, exp, project, timeline };
}

const claimAll = (p: WorkerPrincipal, workerId: string, taskIds: string[] = []) =>
	poll(p, workerId, { capacity: 2, taskIds });

describe("authenticateWorker", () => {
	it("knows a key by its secret and remembers when it was used", async () => {
		const { id, secret } = await createWorkerKey({
			name: "rig",
			organizationId: org.id,
			createdById: owner.user.id,
		});
		expect(secret.startsWith("ppw_")).toBe(true);
		expect(await authenticateWorker(`Bearer ${secret}`, {} as App.Locals)).toEqual({
			kind: "key",
			keyId: id,
			organizationId: org.id,
		});
		const key = await prisma.workerKey.findUniqueOrThrow({ where: { id } });
		expect(key.lastUsedAt).not.toBeNull();
		// only its hash is stored
		expect(key.hash).not.toContain(secret.slice(4));
	});

	it("401 for an unknown key and without a session", async () => {
		await expectStatus(authenticateWorker("Bearer ppw_nope", {} as App.Locals), 401);
		await expectStatus(authenticateWorker(undefined, {} as App.Locals), 401);
	});

	it("takes a signed-in user (PostPin Desktop)", async () => {
		const locals = { user: owner.user, session: { id: "s" } } as unknown as App.Locals;
		expect(await authenticateWorker(undefined, locals)).toEqual({
			kind: "user",
			userId: owner.user.id,
		});
	});
});

describe("hello", () => {
	it("registers the worker and says whether it speaks the protocol", async () => {
		const p = await keyWorker(null, "worker-0001");
		const worker = await prisma.processingWorker.findUniqueOrThrow({
			where: { id: "worker-0001" },
		});
		expect(worker).toMatchObject({ steps: STEPS, concurrency: 2, protocol: WORKER_PROTOCOL });
		const old = await hello(p, helloBody("worker-0001", { protocol: WORKER_PROTOCOL + 1 }));
		expect(old.compatible).toBe(false);
	});

	it("keeps the machine's diagnostics, cut to size, and drops them for a worker without", async () => {
		const p = await keyWorker(null, "worker-0002");
		await hello(
			p,
			helloBody("worker-0002", {
				diagnostics: {
					runtime: "docker",
					os: "Debian GNU/Linux 13 (trixie)",
					arch: "x64",
					cpu: "AMD Ryzen 9 9950X",
					cores: 32,
					memory: 64 * 1024 ** 3,
					ffmpeg: "9.1",
					gpus: ["NVIDIA driver 580.95.05", "/dev/dri/renderD128 (amdgpu)"],
					hardware: [
						{ encoder: "h264_nvenc", works: false, error: "x".repeat(1000) },
						{ encoder: "h264_vaapi", device: "/dev/dri/renderD128", works: true },
					],
				},
			}),
		);
		const [listed] = (await listWorkers("all")).filter((w) => w.id === "worker-0002");
		expect(listed!.diagnostics).toMatchObject({ runtime: "docker", cores: 32, ffmpeg: "9.1" });
		expect(listed!.diagnostics!.hardware[0]!.error).toHaveLength(300);
		expect(listed!.diagnostics!.hardware[1]).toEqual({
			encoder: "h264_vaapi",
			device: "/dev/dri/renderD128",
			works: true,
		});

		await hello(p, helloBody("worker-0002"));
		const [old] = (await listWorkers("all")).filter((w) => w.id === "worker-0002");
		expect(old!.diagnostics).toBeNull();
	});

	it("409 when another key uses the worker id", async () => {
		await keyWorker(org.id, "worker-0001");
		const { secret } = await createWorkerKey({
			name: "x",
			organizationId: other.id,
			createdById: owner.user.id,
		});
		const p = await authenticateWorker(`Bearer ${secret}`, {} as App.Locals);
		await expectStatus(hello(p, helloBody("worker-0001")), 409);
	});

	it("a Desktop is only offered for organizations that allow it and where its user uploads", async () => {
		const reviewerOrg = await f.createOrg();
		await f.createMember(reviewerOrg, Persona.REVIEWER, owner.user);
		const blocking = await f.createOrg();
		await f.createMember(blocking, Persona.MEMBER, owner.user);
		await prisma.organization.update({
			where: { id: blocking.id },
			data: { allowDesktopWorkers: false },
		});

		const p: WorkerPrincipal = { kind: "user", userId: owner.user.id };
		await hello(
			p,
			helloBody("desktop-001", {
				organizationIds: [org.id, reviewerOrg.id, blocking.id, other.id],
			}),
		);
		const worker = await prisma.processingWorker.findUniqueOrThrow({
			where: { id: "desktop-001" },
		});
		expect(worker.organizationIds).toEqual([org.id]);
	});
});

describe("desktopWorkerOrganizations", () => {
	it("lists where the user uploads, with whether the organization takes Desktops", async () => {
		const blocking = await f.createOrg({ name: "Blocking" });
		await f.createMember(blocking, Persona.MEMBER, owner.user);
		await prisma.organization.update({
			where: { id: blocking.id },
			data: { allowDesktopWorkers: false },
		});
		const reviewing = await f.createOrg();
		await f.createMember(reviewing, Persona.REVIEWER, owner.user);

		const list = await desktopWorkerOrganizations({ kind: "user", userId: owner.user.id });
		expect(list.map((o) => [o.id, o.allowed]).sort()).toEqual(
			[
				[org.id, true],
				[blocking.id, false],
			].sort(),
		);
	});

	it("403 for a worker key", async () => {
		const p = await keyWorker(org.id, "worker-0001");
		await expectStatus(desktopWorkerOrganizations(p), 403);
	});
});

describe("poll", () => {
	it("an organization's key only claims that organization's media", async () => {
		const own = await pendingTask(org);
		const foreign = await pendingTask(other);
		const p = await keyWorker(org.id, "worker-0001");

		const res = await claimAll(p, "worker-0001");
		expect(res.tasks.map((t) => t.id)).toEqual([own.task.id]);
		const left = await prisma.processingTask.findUniqueOrThrow({ where: { id: foreign.task.id } });
		expect(left.status).toBe("PENDING");
	});

	it("hands out only the step's input, not what the server keeps for itself", async () => {
		const { step } = await pendingTask(org);
		const p = await keyWorker(org.id, "worker-0001");
		const res = await claimAll(p, "worker-0001");
		expect(res.tasks[0]!.steps).toEqual([
			{
				id: step.id,
				name: "probe",
				input: { source: { kind: "original" } },
				outputs: step.outputs,
			},
		]);
	});

	it("an instance worker leaves young media to the organization's own online worker", async () => {
		const young = await pendingTask(org, new Date());
		const old = await pendingTask(org, new Date(Date.now() - ORG_PREFERENCE_MS - 1000));
		await keyWorker(org.id, "own-worker"); // online, but doesn't poll in this test
		const instance = await keyWorker(null, "instance-01");

		const res = await claimAll(instance, "instance-01");
		expect(res.tasks.map((t) => t.id)).toEqual([old.task.id]);
		expect(
			(await prisma.processingTask.findUniqueOrThrow({ where: { id: young.task.id } })).status,
		).toBe("PENDING");
	});

	it("an instance worker takes young media when the organization has no worker online", async () => {
		const young = await pendingTask(org, new Date());
		const instance = await keyWorker(null, "instance-01");
		const res = await claimAll(instance, "instance-01");
		expect(res.tasks.map((t) => t.id)).toEqual([young.task.id]);
	});

	it("a Desktop only claims media its user may see", async () => {
		const member = await f.createMember(org, Persona.MEMBER);
		const visible = await pendingTask(org);
		const hidden = await pendingTask(org);
		await f.grant(member, { timelineId: visible.timeline.id });

		const p: WorkerPrincipal = { kind: "user", userId: member.user.id };
		await hello(p, helloBody("desktop-001", { organizationIds: [org.id] }));
		const res = await claimAll(p, "desktop-001");
		expect(res.tasks.map((t) => t.id)).toEqual([visible.task.id]);
		expect(
			(await prisma.processingTask.findUniqueOrThrow({ where: { id: hidden.task.id } })).status,
		).toBe("PENDING");
	});

	it("takes nothing new while paused, and reports tasks it lost", async () => {
		await pendingTask(org);
		const p = await keyWorker(org.id, "worker-0001");
		const res = await poll(p, "worker-0001", { capacity: 2, taskIds: ["gone"], paused: true });
		expect(res.tasks).toEqual([]);
		expect(res.lost).toEqual(["gone"]);
	});

	it("a worker that stops is offline right away, and gets no media until it polls again", async () => {
		await pendingTask(org);
		const p = await keyWorker(org.id, "worker-0001");
		await poll(p, "worker-0001", { capacity: 0, taskIds: [], stopping: true });
		const [listed] = await listWorkers({ organizationId: org.id });
		expect(listed).toMatchObject({ id: "worker-0001", online: false });
		expect(
			await prisma.processingWorker.count({
				where: eligibleWorkersWhere({ organizationId: org.id, allowDesktop: false }),
			}),
		).toBe(0);

		await poll(p, "worker-0001", { capacity: 0, taskIds: [] });
		expect((await listWorkers({ organizationId: org.id }))[0]!.online).toBe(true);
	});

	it("given back with a step left, the server runs it; without, the task is free again", async () => {
		const busy = await pendingTask(org);
		const idle = await pendingTask(org);
		await prisma.processingStep.update({
			where: { id: idle.step.id },
			data: { status: "COMPLETED" },
		});
		const p = await keyWorker(org.id, "worker-0001");
		await claimAll(p, "worker-0001");

		await poll(p, "worker-0001", {
			capacity: 0,
			taskIds: [],
			release: [busy.task.id, idle.task.id],
		});
		const tasks = await prisma.processingTask.findMany({ include: { steps: true } });
		const byId = new Map(tasks.map((t) => [t.id, t]));
		expect(byId.get(busy.task.id)).toMatchObject({ status: "LOCAL", workerId: null });
		expect(byId.get(busy.task.id)!.steps[0]!.status).toBe("FAILED");
		expect(byId.get(idle.task.id)).toMatchObject({ status: "RELEASED", workerId: null });
	});

	it("404 for a worker id of another key", async () => {
		await keyWorker(org.id, "worker-0001");
		const otherKey = await keyWorker(org.id, "worker-0002");
		await expectStatus(claimAll(otherKey, "worker-0001"), 404);
	});
});

describe("steps", () => {
	async function claimed() {
		const t = await pendingTask(org);
		const p = await keyWorker(org.id, "worker-0001");
		await claimAll(p, "worker-0001");
		return { ...t, p };
	}

	it("runs a step: start, its source, an upload for its output, the result", async () => {
		const { p, step } = await claimed();
		await startStep(p, "worker-0001", step.id);
		const { url } = await stepSource(p, "worker-0001", step.id, { kind: "original" });
		expect(new URL(url).pathname).toMatch(/\/original$/);
		await stepUploadUrl(p, "worker-0001", step.id, step.outputs[0]!, "image/png");
		await completeStep(p, "worker-0001", step.id, { ok: true });
		const done = await prisma.processingStep.findUniqueOrThrow({ where: { id: step.id } });
		expect(done).toMatchObject({ status: "COMPLETED", result: { ok: true }, progress: 1 });
	});

	it("403 for a source or a key the step doesn't have", async () => {
		const { p, step } = await claimed();
		await startStep(p, "worker-0001", step.id);
		await expectStatus(stepSource(p, "worker-0001", step.id, { kind: "proxy", proxyId: "x" }), 403);
		await expectStatus(
			stepUploadUrl(p, "worker-0001", step.id, `${step.id}/original`, "video/mp4"),
			403,
		);
	});

	it("409 for a result before the start, and for a failure after the result", async () => {
		const { p, step } = await claimed();
		await expectStatus(completeStep(p, "worker-0001", step.id, {}), 409);
		await startStep(p, "worker-0001", step.id);
		await completeStep(p, "worker-0001", step.id, {});
		await expectStatus(failStep(p, "worker-0001", step.id, "late"), 409);
	});

	it("404 for a step of a media the worker doesn't hold", async () => {
		const { step } = await pendingTask(org);
		const p = await keyWorker(other.id, "worker-0009");
		await expectStatus(startStep(p, "worker-0009", step.id), 404);
	});
});

describe("listWorkers", () => {
	it("the admins see every worker, with the organizations it processes for", async () => {
		await keyWorker(null, "instance-01");
		await keyWorker(org.id, "org-worker-01");
		await hello(
			{ kind: "user", userId: owner.user.id },
			helloBody("desktop-001", { organizationIds: [org.id] }),
		);

		const all = await listWorkers("all");
		expect(Object.fromEntries(all.map((w) => [w.id, w.organizations]))).toEqual({
			"instance-01": null,
			"org-worker-01": [org.name],
			"desktop-001": [org.name],
		});

		const instance = await listWorkers({ organizationId: null });
		expect(instance.map((w) => w.id)).toEqual(["instance-01"]);
		const own = await listWorkers({ organizationId: org.id });
		expect(own.map((w) => w.id).sort()).toEqual(["desktop-001", "org-worker-01"]);
	});
});
