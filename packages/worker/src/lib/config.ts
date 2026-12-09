import type { WorkerOptions } from "bullmq";
import { Queues, type QueueName } from "@postpin-io/shared/queue";

export const queues = {
	// transcodes run here one at a time (see delegate()'s `exclusive`); the other slots are for
	// the jobs a remote worker runs, which only check in now and then
	[Queues.heavy]: { concurrency: 8 },
	[Queues.light]: { concurrency: 8 },
	[Queues.maintenance]: { concurrency: 1 },
} satisfies Record<QueueName, Omit<WorkerOptions, "connection">>;
