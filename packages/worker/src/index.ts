import { createSentry } from "@postpin-io/shared/logic/sentry";
import { Queues, getQueue } from "@postpin-io/shared/queue";
import { queues } from "./lib/config.ts";
import { env } from "./lib/env.ts";
import { createWorker } from "./lib/worker.ts";
import { prisma } from "./lib/database.ts";
import { storeImageSizes } from "./lib/image-sizes.ts";
import { registerShutdown, SHUTDOWN_TIMEOUT_MS } from "./lib/shutdown.ts";
import { heavyHandlers, lightHandlers, maintenanceHandlers } from "./lib/queue.ts";
import { queueReorientBackfill } from "./handlers/reorient.ts";
import { configureFfmpeg } from "./lib/ffmpeg.ts";
import { tlsArgs } from "./remote/machine.ts";

// The Linux build uses mbedTLS and needs the system CA bundle for HTTPS storage.
configureFfmpeg({ tlsArgs: tlsArgs() });

export const heavyWorker = createWorker(Queues.heavy, heavyHandlers, env, queues[Queues.heavy]);
export const lightWorker = createWorker(Queues.light, lightHandlers, env, queues[Queues.light]);

export const maintenanceWorker = createWorker(
	Queues.maintenance,
	maintenanceHandlers,
	env,
	queues[Queues.maintenance],
);

declare const __POSTPIN_VERSION__: string | undefined;
const sentry = createSentry(process.env.SENTRY_DSN?.trim());
if (sentry) {
	const release =
		process.env.POSTPIN_VERSION ||
		(typeof __POSTPIN_VERSION__ === "string" ? __POSTPIN_VERSION__ : "dev");
	for (const worker of [heavyWorker, lightWorker, maintenanceWorker]) {
		worker.on("failed", (_job, error) => sentry.capture(error, "worker", release));
	}
}

lightWorker.on("failed", async (job) => {
	if (job?.name !== "setMediaProcessingDone") return;
	await prisma.media.update({
		where: {
			id: job.data.mediaId,
		},
		data: {
			status: "FAILED",
		},
	});
	// images of the steps that did succeed still take up space
	await storeImageSizes(job.data.mediaId).catch((err: unknown) =>
		console.error(`Measuring the images of ${job.data.mediaId} failed`, err),
	);
});

const maintenanceQueue = getQueue(Queues.maintenance, env);
await maintenanceQueue.upsertJobScheduler(
	"cleanup-daily",
	{ pattern: "0 3 * * *", tz: "Europe/Berlin" },
	{ name: "cleanup", data: {}, opts: { removeOnComplete: 30, removeOnFail: 100 } },
);

// One job however many workers start (same id); it skips the migrations that finished. Removed
// when done or failed, so the next start queues it again: a failed one is then retried
await maintenanceQueue.add(
	"dataMigrations",
	{},
	{ jobId: "dataMigrations", removeOnComplete: true, removeOnFail: true },
);

// Exports from before vertical video: their images are rendered again in portrait boxes. Not
// awaited, so the workers start and shut down without waiting for it; a failure only delays it
// to the next start
void queueReorientBackfill()
	.then((count) => count > 0 && console.log(`Reorienting ${count} media`))
	.catch((err: unknown) => console.error("Queueing the reorient backfill failed", err));

registerShutdown({
	workers: [heavyWorker, lightWorker, maintenanceWorker],
	timeoutMs: SHUTDOWN_TIMEOUT_MS,
	cleanup: () => Promise.all([maintenanceQueue.close(), prisma.$disconnect()]),
});
