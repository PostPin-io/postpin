// PostPin Desktop as a worker: with the user's session, it processes the uploads of the
// organizations they offer this machine for (and whose admins allow it), like the headless worker.
// It takes no new media on battery and limits its uploads; turned off or on quit, it gives its
// media back and the server takes over.
import { app, BrowserWindow, net, powerMonitor } from "electron";
import Store from "electron-store";
import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import type { DesktopWorkerOrganization } from "@postpin-io/shared/processing";
import { createAuth, findFfmpeg, type AuthOptions } from "@postpin-io/plugin-electron/main";
import {
	configureFfmpeg,
	detectEncoders,
	machineDiagnostics,
	platformName,
	Runner,
	tlsArgs,
} from "@postpin-io/worker/remote";
import { WorkerAPI } from "../ipc/browser/PostPinDesktop";
import type {
	WorkerOrganization,
	WorkerSettings,
	WorkerStatus,
} from "../ipc/common/PostPinDesktop";

// a type, not an interface: electron-store's defaults want an index signature
type Stored = WorkerSettings & {
	/** one id per server, kept so the machine stays the same worker in the lists */
	workerIds: Record<string, string>;
};

const DEFAULTS: Stored = {
	enabled: false,
	organizationIds: [],
	uploadLimitMbit: 0,
	pauseOnBattery: true,
	workerIds: {},
};

export function createDesktopWorker(options: AuthOptions & { ffmpegDir: string }) {
	const auth = createAuth(options);
	// conf's defaults type also spells out "workerIds.<server>" keys, which a Record can't satisfy
	const store = new Store<Stored>({ name: "worker", defaults: DEFAULTS as Partial<Stored> });
	let runner: Runner | null = null;
	let detected: Awaited<ReturnType<typeof detectEncoders>> | null = null;
	let diagnostics: ReturnType<typeof machineDiagnostics> | null = null;
	let problem: string | null = null;
	const listeners = new Set<(status: WorkerStatus) => void>();

	const settings = (): WorkerSettings => ({
		enabled: store.get("enabled"),
		organizationIds: store.get("organizationIds"),
		uploadLimitMbit: store.get("uploadLimitMbit"),
		pauseOnBattery: store.get("pauseOnBattery"),
	});
	const onBattery = () => store.get("pauseOnBattery") && powerMonitor.isOnBatteryPower();

	function workerId() {
		const server = new URL(auth.getServerUrl()).origin;
		const ids = store.get("workerIds");
		if (!ids[server]) store.set("workerIds", { ...ids, [server]: randomUUID() });
		return store.get("workerIds")[server]!;
	}

	function status(): WorkerStatus {
		const s = settings();
		const r = runner?.status();
		const steps = r?.tasks.flatMap((t) => t.steps) ?? [];
		const state = !s.enabled
			? "off"
			: problem === "signedOut"
				? "signedOut"
				: s.organizationIds.length === 0
					? "noOrganizations"
					: !r
						? problem
							? "error"
							: "starting"
						: r.state === "running" && onBattery()
							? "paused"
							: r.state === "running" && r.problem
								? "error"
								: r.state;
		const shownProblem = problem && problem !== "signedOut" ? problem : r?.problem;
		return {
			enabled: s.enabled,
			state,
			...(shownProblem && { problem: shownProblem }),
			media: r?.tasks.length ?? 0,
			...(steps[0] && { step: steps[0].name, progress: steps[0].progress }),
			...(detected?.encoders[0] && { encoder: detected.encoders[0] }),
			uploadLimitMbit: s.uploadLimitMbit,
			pauseOnBattery: s.pauseOnBattery,
		};
	}

	const notify = () => {
		const current = status();
		for (const listener of listeners) listener(current);
	};

	async function stop() {
		const current = runner;
		runner = null;
		if (current) await current.stop(5_000);
	}

	/** (Re)starts with the current settings and session, or stops when off */
	async function apply() {
		await stop();
		problem = null;
		const s = settings();
		if (!s.enabled || s.organizationIds.length === 0) return notify();
		const token = await auth.getToken();
		if (!token) {
			problem = "signedOut";
			return notify();
		}
		try {
			const ffmpeg = findFfmpeg(options.ffmpegDir);
			configureFfmpeg({ ...ffmpeg, tlsArgs: tlsArgs(), logOutput: false });
			detected ??= await detectEncoders(ffmpeg.ffmpeg);
			diagnostics ??= machineDiagnostics(ffmpeg.ffmpeg, "desktop", detected.attempts);
		} catch (err) {
			problem = `No ffmpeg: ${(err as Error).message}`;
			return notify();
		}
		runner = new Runner({
			serverUrl: auth.getServerUrl(),
			auth: { token: async () => (await auth.getToken()) ?? "" },
			workerId: workerId(),
			name: hostname().replace(/\.local$/, ""),
			version: app.getVersion(),
			platform: `desktop-${platformName()}`,
			encoders: detected.encoders,
			diagnostics,
			// it's the editor's own machine: one media at a time
			concurrency: 1,
			organizationIds: s.organizationIds,
			uploadLimit: (s.uploadLimitMbit * 1_000_000) / 8,
			isPaused: onBattery,
			log: (message) => console.log(`[worker] ${message}`),
			// the app's own updater handles new releases
			onIncompatible: () => notify(),
		});
		void runner.start();
		notify();
	}

	async function organizations(): Promise<WorkerOrganization[]> {
		const token = await auth.getToken();
		if (!token) throw new Error("Sign in first");
		const res = await net.fetch(`${auth.getServerUrl()}/api/v1/worker/organizations`, {
			headers: { Authorization: `Bearer ${token}` },
		});
		if (!res.ok) throw new Error(`The server answered ${res.status}`);
		const list = (await res.json()) as DesktopWorkerOrganization[];
		const offered = new Set(store.get("organizationIds"));
		return list.map((o) => ({ ...o, offered: offered.has(o.id) }));
	}

	async function save(next: WorkerSettings) {
		const before = settings();
		store.set({
			enabled: next.enabled,
			organizationIds: [...new Set(next.organizationIds)],
			uploadLimitMbit: Math.max(0, next.uploadLimitMbit || 0),
			pauseOnBattery: next.pauseOnBattery,
		});
		const needsRestart =
			before.enabled !== next.enabled ||
			before.organizationIds.join() !== [...new Set(next.organizationIds)].join() ||
			!runner;
		if (needsRestart) await apply();
		else {
			runner?.setUploadLimit((store.get("uploadLimitMbit") * 1_000_000) / 8);
			notify();
		}
		return status();
	}

	// what the window shows: the status changes with every step and every poll
	setInterval(() => listeners.size > 0 && notify(), 2_000).unref();
	// signing in or out happens in the window: start once there is a session, stop without one
	setInterval(() => {
		if (!store.get("enabled")) return;
		void auth.getToken().then((token) => {
			if (token && problem === "signedOut") void apply();
			else if (!token && runner) {
				void stop().then(() => {
					problem = "signedOut";
					notify();
				});
			}
		});
	}, 10_000).unref();
	powerMonitor.on("on-battery", notify);
	powerMonitor.on("on-ac", notify);

	// gives the media back before quitting, so the server needn't wait for the lease to run out
	let quitting = false;
	app.on("before-quit", (event) => {
		if (quitting || !runner) return;
		event.preventDefault();
		quitting = true;
		void stop().finally(() => app.quit());
	});

	return {
		start: apply,
		expose(win: BrowserWindow) {
			const dispatcher = WorkerAPI.for(win.webContents).setImplementation({
				getWorkerStatus: async () => status(),
				getWorkerOrganizations: () => organizations(),
				saveWorkerSettings: (s) => save(s),
			});
			const listener = (s: WorkerStatus) => dispatcher.dispatchWorkerStatusChanged(s);
			listeners.add(listener);
			win.on("closed", () => listeners.delete(listener));
		},
	};
}
