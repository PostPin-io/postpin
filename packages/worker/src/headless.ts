// The headless remote worker: the Docker image with POSTPIN_WORKER_KEY set, or the postpin-worker
// binary. It only talks to the server's runner API, no database, Redis or bucket credentials.
//
//   postpin-worker --url https://postpin.example.com --key ppw_… [--concurrency 2] [--no-update]
//
// The same as environment variables: POSTPIN_URL, POSTPIN_WORKER_KEY, POSTPIN_WORKER_CONCURRENCY,
// POSTPIN_WORKER_NAME, POSTPIN_WORKER_NO_UPDATE=1. Its id is kept in POSTPIN_WORKER_DIR
// (default: the user's config folder), so it shows up as the same worker after a restart.
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import * as os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { configureFfmpeg } from "./lib/ffmpeg.ts";
import {
	defaultConcurrency,
	detectEncoders,
	machineDiagnostics,
	platformName,
	tlsArgs,
} from "./remote/machine.ts";
import { diagnose } from "./remote/diagnose.ts";
import { Runner, type RunnerOptions } from "./remote/runner.ts";
import { cleanUpOldFiles, installRelease, isReleaseVersion, relaunch } from "./remote/update.ts";

declare const __POSTPIN_VERSION__: string | undefined;
const VERSION =
	process.env["POSTPIN_VERSION"] ||
	(typeof __POSTPIN_VERSION__ === "string" ? __POSTPIN_VERSION__ : "0.0.0-dev");

const USAGE = `PostPin worker ${VERSION}: processes uploads for a PostPin server

Usage: postpin-worker --url <server> --key <worker key> [options]

  --url <url>          the PostPin server, e.g. https://postpin.example.com  (POSTPIN_URL)
  --key <key>          a worker key, ppw_…                                 (POSTPIN_WORKER_KEY)
  --concurrency <n>    media at once (default: from the machine)   (POSTPIN_WORKER_CONCURRENCY)
  --name <name>        shown in PostPin's worker list (default: host name)  (POSTPIN_WORKER_NAME)
  --no-update          don't update to the server's version     (POSTPIN_WORKER_NO_UPDATE=1)
  --diagnose           show what it finds on this machine and encode a test clip with every
                       encoder that works, then exit; needs no server
  POSTPIN_WORKER_VERBOSE=1 prints ffmpeg's output
  --version, --help
`;

/** Single executable (the binary release), not the Docker image or `node dist/headless.cjs` */
function isBinary() {
	try {
		// eslint-disable-next-line @typescript-eslint/no-require-imports
		return (require("node:sea") as { isSea(): boolean }).isSea();
	} catch {
		return false;
	}
}

function configDir() {
	if (process.env["POSTPIN_WORKER_DIR"]) return process.env["POSTPIN_WORKER_DIR"];
	if (process.platform === "win32" && process.env["APPDATA"]) {
		return path.join(process.env["APPDATA"], "PostPin Worker");
	}
	if (process.platform === "darwin") {
		return path.join(os.homedir(), "Library", "Application Support", "PostPin Worker");
	}
	const base = process.env["XDG_CONFIG_HOME"] ?? path.join(os.homedir(), ".config");
	return path.join(base, "postpin-worker");
}

/** The worker's id, made once; separate ids per server, a machine may work for several */
function workerId(serverUrl: string): string {
	const dir = configDir();
	const file = path.join(dir, "worker.json");
	let ids: Record<string, string> = {};
	try {
		ids = JSON.parse(readFileSync(file, "utf8")) as Record<string, string>;
	} catch {
		// first start
	}
	const server = new URL(serverUrl).origin;
	if (!ids[server]) {
		ids[server] = randomUUID();
		try {
			mkdirSync(dir, { recursive: true });
			writeFileSync(file, JSON.stringify(ids, null, "\t"));
		} catch (err) {
			console.warn(`Cannot keep the worker id in ${file}, it changes on restart: ${String(err)}`);
		}
	}
	return ids[server];
}

async function main() {
	const { values } = parseArgs({
		options: {
			url: { type: "string" },
			key: { type: "string" },
			concurrency: { type: "string" },
			name: { type: "string" },
			"no-update": { type: "boolean" },
			diagnose: { type: "boolean" },
			version: { type: "boolean" },
			help: { type: "boolean", short: "h" },
		},
	});
	if (values.help) return void console.log(USAGE);
	if (values.version) return void console.log(VERSION);

	const serverUrl = values.url ?? process.env["POSTPIN_URL"];
	const key = values.key ?? process.env["POSTPIN_WORKER_KEY"];
	if ((!serverUrl || !key) && !values.diagnose) {
		console.error(USAGE);
		process.exit(2);
	}
	const binary = isBinary();
	const update =
		binary &&
		!values["no-update"] &&
		!/^(1|true)$/i.test(process.env["POSTPIN_WORKER_NO_UPDATE"] ?? "");

	// the binary release ships ffmpeg next to itself; elsewhere it is on the PATH
	const exe = process.platform === "win32" ? ".exe" : "";
	const binDir = binary ? path.dirname(process.execPath) : null;
	const ffmpegPath =
		process.env["FFMPEG_PATH"] ?? (binDir ? path.join(binDir, `ffmpeg${exe}`) : "ffmpeg");
	const ffprobePath =
		process.env["FFPROBE_PATH"] ?? (binDir ? path.join(binDir, `ffprobe${exe}`) : "ffprobe");
	for (const bin of [ffmpegPath, ffprobePath]) {
		if (spawnSync(bin, ["-version"], { stdio: "ignore" }).status !== 0) {
			console.error(`Cannot run ${bin}: set FFMPEG_PATH and FFPROBE_PATH, or put both on the PATH`);
			process.exit(1);
		}
	}
	const tls = tlsArgs();
	if (process.platform === "linux" && !tls.includes("-ca_file")) {
		console.warn(
			"No CA certificates found: https downloads will fail. Install ca-certificates or set SSL_CERT_FILE",
		);
	}
	configureFfmpeg({
		ffmpeg: ffmpegPath,
		ffprobe: ffprobePath,
		tlsArgs: tls,
		logOutput: process.env["POSTPIN_WORKER_VERBOSE"] === "1",
	});
	if (binary && !values.diagnose) cleanUpOldFiles();

	const { encoders, attempts } = await detectEncoders(ffmpegPath);
	const diagnostics = machineDiagnostics(
		ffmpegPath,
		process.env["POSTPIN_DOCKER"] ? "docker" : "program",
		attempts,
	);
	if (values.diagnose) {
		process.exit((await diagnose(ffmpegPath, ffprobePath, encoders, diagnostics)) ? 0 : 1);
	}
	if (!serverUrl || !key) return;
	for (const a of attempts.filter((a) => !a.works)) {
		console.log(`${a.encoder}${a.device ? ` on ${a.device}` : ""} doesn't work: ${a.error}`);
	}
	const concurrencyArg = values.concurrency ?? process.env["POSTPIN_WORKER_CONCURRENCY"];
	const concurrency = concurrencyArg ? Number(concurrencyArg) : defaultConcurrency(encoders);
	if (!Number.isInteger(concurrency) || concurrency < 1) {
		console.error(`--concurrency: expected a whole number from 1, got ${concurrencyArg}`);
		process.exit(2);
	}
	console.log(
		`PostPin worker ${VERSION} on ${platformName()}: ${concurrency} at once, encoders ${encoders.join(", ")}`,
	);

	const options: RunnerOptions = {
		serverUrl,
		auth: { key },
		workerId: workerId(serverUrl),
		name: values.name ?? process.env["POSTPIN_WORKER_NAME"] ?? os.hostname(),
		version: VERSION,
		platform: platformName(),
		encoders,
		concurrency,
		diagnostics,
		onHello: (hello) => {
			if (!update || updating || hello.serverVersion === VERSION) return;
			if (!isReleaseVersion(hello.serverVersion)) return;
			// a failed download is tried again an hour later, not on every hello
			if (Date.now() - lastUpdateAttempt < 3_600_000) return;
			lastUpdateAttempt = Date.now();
			updating = true;
			void (async () => {
				console.log(`Updating to ${hello.serverVersion}, the server's version`);
				await current.stop();
				try {
					await installRelease(hello.serverVersion);
				} catch (err) {
					console.error(`The update failed, going on with ${VERSION}: ${String(err)}`);
					updating = false;
					current = new Runner(options);
					void current.start();
					return;
				}
				relaunch();
			})();
		},
	};
	let updating = false;
	let lastUpdateAttempt = 0;
	let current = new Runner(options);

	let stopping = false;
	for (const signal of ["SIGINT", "SIGTERM"] as const) {
		process.on(signal, () => {
			if (stopping) process.exit(1);
			stopping = true;
			console.log(`${signal}: finishing the running steps, then giving the media back`);
			void current.stop().then(() => process.exit(0));
		});
	}
	await current.start();
}

main().catch((err: unknown) => {
	console.error(err);
	process.exit(1);
});
