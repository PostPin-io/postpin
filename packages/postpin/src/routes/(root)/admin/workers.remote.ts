import { command, getRequestEvent, query } from "$app/server";
import * as v from "valibot";
import * as env from "$app/env/private";
import { requireSystemAdmin } from "#lib/server/system-admin.ts";
import {
	createWorkerKey,
	deleteWorkerKey,
	listWorkerKeys,
	listWorkers,
} from "#lib/server/workers.ts";

const INSTANCE = { organizationId: null };

/** The instance keys and their workers, which process every organization's media */
export const getInstanceWorkers = query(async () => {
	requireSystemAdmin();
	const [keys, workers] = await Promise.all([listWorkerKeys(INSTANCE), listWorkers(INSTANCE)]);
	return {
		keys,
		workers,
		serverUrl: env.BETTER_AUTH_URL,
		timeoutSeconds: env.REMOTE_WORKER_TIMEOUT,
	};
});

export const createInstanceWorkerKey = command(
	v.object({ name: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(100)) }),
	async ({ name }) => {
		requireSystemAdmin();
		const { user } = getRequestEvent().locals;
		const key = await createWorkerKey({ name, organizationId: null, createdById: user!.id });
		await getInstanceWorkers().refresh();
		return key;
	},
);

export const deleteInstanceWorkerKey = command(v.string(), async (id) => {
	requireSystemAdmin();
	await deleteWorkerKey(id, INSTANCE);
	await getInstanceWorkers().refresh();
});
