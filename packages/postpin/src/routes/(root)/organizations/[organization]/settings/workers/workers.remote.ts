import { command, getRequestEvent, query } from "$app/server";
import { error } from "@sveltejs/kit";
import * as v from "valibot";
import * as env from "$app/env/private";
import { prisma } from "#lib/server/database.ts";
import { authorize } from "#lib/server/org-access.ts";
import {
	createWorkerKey,
	deleteWorkerKey,
	listWorkerKeys,
	listWorkers,
} from "#lib/server/workers.ts";

/** Only owners and admins: worker keys read every media of the organization */
async function requireSettings(slug: string) {
	const org = await prisma.organization.findUnique({ where: { slug }, select: { id: true } });
	if (!org) error(404, "Organization not found");
	await authorize("organization", "updateSettings", { type: "organization", id: org.id });
	return org.id;
}

export const getOrganizationWorkers = query(v.string(), async (slug) => {
	const organizationId = await requireSettings(slug);
	const [org, keys, workers, instanceOnline] = await Promise.all([
		prisma.organization.findUniqueOrThrow({
			where: { id: organizationId },
			select: { id: true, allowDesktopWorkers: true, clientTranscode: true },
		}),
		listWorkerKeys({ organizationId }),
		listWorkers({ organizationId }),
		prisma.processingWorker.count({
			where: {
				key: { organizationId: null },
				stopped: false,
				lastSeenAt: { gte: new Date(Date.now() - 60_000) },
			},
		}),
	]);
	return {
		organizationId,
		allowDesktopWorkers: org.allowDesktopWorkers,
		clientTranscode: org.clientTranscode,
		/** the server's TRANSCODE_MODE: "server" overrides clientTranscode */
		serverTranscodeMode: env.TRANSCODE_MODE,
		keys,
		workers,
		instanceWorkersOnline: instanceOnline,
		serverUrl: env.BETTER_AUTH_URL,
		remoteWorkersEnabled: env.REMOTE_WORKER_TIMEOUT > 0,
	};
});

export const updateWorkerSettings = command(
	v.object({
		slug: v.string(),
		allowDesktopWorkers: v.optional(v.boolean()),
		clientTranscode: v.optional(v.picklist(["ALLOWED", "DISABLED", "REQUIRED"])),
	}),
	async ({ slug, ...data }) => {
		const organizationId = await requireSettings(slug);
		await prisma.organization.update({ where: { id: organizationId }, data });
		if (data.allowDesktopWorkers === false) {
			// the Desktops stop getting its media on their next poll; what they hold runs out
			const desktops = await prisma.processingWorker.findMany({
				where: { userId: { not: null }, organizationIds: { has: organizationId } },
				select: { id: true, organizationIds: true },
			});
			for (const desktop of desktops) {
				await prisma.processingWorker.update({
					where: { id: desktop.id },
					data: { organizationIds: desktop.organizationIds.filter((id) => id !== organizationId) },
				});
			}
		}
		await getOrganizationWorkers(slug).refresh();
	},
);

export const createOrganizationWorkerKey = command(
	v.object({
		slug: v.string(),
		name: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(100)),
	}),
	async ({ slug, name }) => {
		const organizationId = await requireSettings(slug);
		const { user } = getRequestEvent().locals;
		const key = await createWorkerKey({ name, organizationId, createdById: user!.id });
		await getOrganizationWorkers(slug).refresh();
		return key;
	},
);

export const deleteOrganizationWorkerKey = command(
	v.object({ slug: v.string(), id: v.string() }),
	async ({ slug, id }) => {
		const organizationId = await requireSettings(slug);
		await deleteWorkerKey(id, { organizationId });
		await getOrganizationWorkers(slug).refresh();
	},
);
