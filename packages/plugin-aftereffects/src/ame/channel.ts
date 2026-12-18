// UXP's plugin manager only reaches plugins in the same host. The two panels exchange
// short-lived job files in this user's home folder, never through the PostPin server.
import { fs, os, sep } from "@postpin-io/plugin-uxp/host";
import type { Request } from "./encode";

const dir = `${os.homedir()}${sep}.postpin-ame`;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const pickupMs = 15_000;
const remove = (file: string) => fs.unlink(file).catch(() => {});
const write = (file: string, data: unknown) =>
	fs.writeFile(file, JSON.stringify(data), { encoding: "utf-8" });
async function read<T>(file: string): Promise<T | null> {
	try {
		return JSON.parse(await fs.readFile(file, { encoding: "utf-8" }));
	} catch {
		// The other panel might be in the middle of writing the next progress update.
		return null;
	}
}

async function ensureFolder() {
	try {
		await fs.mkdir(dir);
	} catch {
		await fs.lstat(dir);
	}
}

type Reply = { percent: number; time: number; output?: string; error?: string };
type Work = { expires: number; request: Request };

export async function sendToMediaEncoder(request: Request, progress: (percent: number) => void) {
	await ensureFolder();
	const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
	const base = `${dir}${sep}${id}`;
	const expires = Date.now() + pickupMs;
	let lastSeen = 0;
	try {
		await write(base + ".tmp", { expires, request });
		await fs.rename(base + ".tmp", base + ".request");
		for (;;) {
			await sleep(500);
			const reply = await read<Reply>(base + ".reply");
			if (reply) {
				if (reply.error) throw new Error(reply.error);
				if (reply.output) return reply.output;
				lastSeen = reply.time;
				progress(reply.percent);
			}
			if (!lastSeen && Date.now() >= expires)
				throw new Error("Open the PostPin panel in Media Encoder 27 or later before rendering.");
			if (lastSeen && Date.now() - lastSeen > 60_000)
				throw new Error("Lost contact with PostPin in Media Encoder. Check its queue.");
		}
	} finally {
		await Promise.all([".tmp", ".request", ".reply"].map((ext) => remove(base + ext)));
	}
}

type Run = (request: Request, progress: (value: number) => void) => Promise<string>;

// Claim by renaming before reading. Two open AME versions must never run the same job.
export async function receive(run: Run) {
	// On an idle panel only read the directory, without creating files on each poll.
	const files: string[] = await fs.readdir(dir).catch(async () => {
		await ensureFolder();
		return [];
	});
	for (const file of files) {
		if (!/^\d+-[a-z0-9]+\.request$/.test(file)) continue;
		const base = dir + sep + file.slice(0, -".request".length);
		try {
			await fs.rename(base + ".request", base + ".claimed");
		} catch {
			continue;
		}
		const work = await read<Work>(base + ".claimed");
		await remove(base + ".claimed");
		if (!work || !(work.expires > Date.now() && work.expires <= Date.now() + pickupMs)) continue;
		let percent = 0;
		const reply = (result: Partial<Reply> = {}) =>
			write(base + ".reply", { percent, time: Date.now(), ...result });
		await reply();
		// Keep the sender informed while AME reads the project or waits on other jobs.
		let done = false;
		let heartbeat = Promise.resolve();
		const timer = setInterval(() => {
			heartbeat = heartbeat
				.then(async () => {
					if (!done) await reply();
				})
				.catch(() => {});
		}, 1500);
		let result: Partial<Reply>;
		try {
			const output = await run(work.request, (value) => {
				percent = value;
			});
			result = { output };
		} catch (err) {
			result = {
				error: (err as Error)?.message || "Media Encoder couldn't render the composition.",
			};
		} finally {
			done = true;
			clearInterval(timer);
			await heartbeat;
		}
		await reply(result);
		if (result.error) throw new Error(result.error);
	}
}
