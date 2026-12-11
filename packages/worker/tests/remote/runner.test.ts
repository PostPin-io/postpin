import { describe, expect, it, vi } from "vitest";
import type { WorkerPoll, WorkerTask } from "@postpin-io/shared/processing";
import { Runner } from "../../src/remote/runner.ts";

interface Call {
	path: string;
	body: unknown;
	headers: Record<string, string>;
}

/** A runner API on fetch: hello, then the polls answer with `rounds` in turn */
function fakeServer(rounds: WorkerTask[][], extra: Partial<Record<string, unknown>> = {}) {
	const calls: Call[] = [];
	let poll = 0;
	const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
		const path = String(url).replace("https://pp.test/api/v1/worker/", "");
		const body = JSON.parse(String(init?.body ?? "null")) as unknown;
		calls.push({ path, body, headers: init?.headers as Record<string, string> });
		const json = (value: unknown) =>
			new Response(JSON.stringify(value), { headers: { "Content-Type": "application/json" } });
		if (path === "hello") {
			return json({
				serverVersion: "1.0.0",
				protocol: 1,
				compatible: true,
				pollIntervalMs: 10,
				scope: { kind: "instance" },
				...extra,
			});
		}
		if (path === "poll") {
			const tasks = rounds[Math.min(poll++, rounds.length - 1)] ?? [];
			return json({ tasks, lost: [], compatible: true });
		}
		if (path.endsWith("/source")) return json({ url: "https://bucket.test/original" });
		return new Response(null, { status: 204 });
	});
	return { calls, fetch: fetch as unknown as typeof globalThis.fetch };
}

const task = (steps: WorkerTask["steps"]): WorkerTask => ({ id: "t1", mediaId: "m1", steps });

function runner(
	fetch: typeof globalThis.fetch,
	run: (name: string, input: unknown) => Promise<unknown>,
) {
	return new Runner({
		serverUrl: "https://pp.test/",
		auth: { key: "ppw_secret" },
		workerId: "worker-0001",
		name: "test",
		version: "1.0.0",
		platform: "test",
		encoders: ["libx264"],
		concurrency: 2,
		log: () => {},
		run: (name, input, ctx) => {
			ctx.progress(0.5);
			return run(name, input);
		},
		fetch,
	});
}

const until = async (check: () => boolean) => {
	for (let i = 0; i < 200 && !check(); i++) await new Promise((r) => setTimeout(r, 5));
	expect(check()).toBe(true);
};

describe("Runner", () => {
	it("says hello with its id and key, then runs each step once and reports the result", async () => {
		const step = {
			id: "s1",
			name: "probe" as const,
			input: { source: { kind: "original" } },
			outputs: [],
		};
		// the step stays listed in the next poll too, as long as the server hasn't seen it start
		const { calls, fetch } = fakeServer([[task([step])], [task([step])], [task([])]]);
		const run = vi.fn(async () => ({ format: {} }));
		const r = runner(fetch, run);
		void r.start();
		await until(() => calls.some((c) => c.path === "steps/s1/complete"));
		await r.stop(100);

		expect(calls[0]!.path).toBe("hello");
		expect(calls[0]!.headers["Authorization"]).toBe("Bearer ppw_secret");
		expect(calls[0]!.headers["X-PostPin-Worker"]).toBe("worker-0001");
		expect(run).toHaveBeenCalledTimes(1);
		expect(run).toHaveBeenCalledWith("probe", { source: { kind: "original" } });
		const paths = calls.map((c) => c.path);
		expect(paths.indexOf("steps/s1/start")).toBeLessThan(paths.indexOf("steps/s1/complete"));
		expect(calls.find((c) => c.path === "steps/s1/complete")!.body).toEqual({
			result: { format: {} },
		});
	});

	it("reports a failed step and gives its media back on stop", async () => {
		const step = { id: "s2", name: "thumbnail" as const, input: {}, outputs: ["m1/thumb"] };
		const { calls, fetch } = fakeServer([[task([step])], [task([])]]);
		const r = runner(fetch, () => Promise.reject(new Error("ffmpeg exited with code 1")));
		void r.start();
		await until(() => calls.some((c) => c.path === "steps/s2/fail"));
		await r.stop(100);

		expect(calls.find((c) => c.path === "steps/s2/fail")!.body).toEqual({
			error: "ffmpeg exited with code 1",
		});
		const last = calls.filter((c) => c.path === "poll").at(-1)!.body as WorkerPoll;
		expect(last.release).toEqual(["t1"]);
		expect(last.capacity).toBe(0);
		// the last poll signs off; none comes after it
		expect(last.stopping).toBe(true);
		expect(calls.filter((c) => c.path === "poll" && (c.body as WorkerPoll).stopping)).toHaveLength(
			1,
		);
	});

	it("takes no new media while paused but keeps renewing its own", async () => {
		const { calls, fetch } = fakeServer([[task([])]]);
		let paused = false;
		const r = new Runner({
			serverUrl: "https://pp.test",
			auth: { key: "ppw_x" },
			workerId: "worker-0001",
			name: "t",
			version: "1",
			platform: "t",
			encoders: ["libx264"],
			concurrency: 3,
			isPaused: () => paused,
			log: () => {},
			fetch,
		});
		void r.start();
		await until(() => calls.filter((c) => c.path === "poll").length >= 2);
		paused = true;
		const before = calls.length;
		await until(() => calls.slice(before).some((c) => c.path === "poll"));
		await r.stop(100);

		const polls = calls.filter((c) => c.path === "poll").map((c) => c.body as WorkerPoll);
		expect(polls[0]!.capacity).toBe(3);
		// holds t1 now: one less
		expect(polls[1]!.capacity).toBe(2);
		expect(polls[1]!.taskIds).toEqual(["t1"]);
		const pausedPoll = polls.find((p) => p.paused)!;
		expect(pausedPoll.capacity).toBe(0);
		expect(pausedPoll.taskIds).toEqual(["t1"]);
	});

	it("gets no work from a server that speaks another protocol", async () => {
		const { calls, fetch } = fakeServer([[]], { compatible: false, protocol: 2 });
		const onIncompatible = vi.fn();
		const r = new Runner({
			serverUrl: "https://pp.test",
			auth: { key: "ppw_x" },
			workerId: "worker-0001",
			name: "t",
			version: "1",
			platform: "t",
			encoders: ["libx264"],
			concurrency: 1,
			log: () => {},
			onIncompatible,
			fetch,
		});
		void r.start();
		await until(() => onIncompatible.mock.calls.length === 1);
		expect(r.status().state).toBe("incompatible");
		await r.stop(10);
		expect(calls.filter((c) => c.path === "poll" && (c.body as WorkerPoll).capacity > 0)).toEqual(
			[],
		);
	});
});
