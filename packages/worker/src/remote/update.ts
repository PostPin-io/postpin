// The headless worker binary updates itself to the server's release: it downloads that release's
// archive from GitHub, checks it against the release's checksums, swaps its files (the running
// executable is renamed away first, which Windows allows) and starts the new one in its place.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const RELEASES =
	process.env["POSTPIN_WORKER_RELEASES_URL"] ??
	"https://github.com/PostPin-io/postpin/releases/download";

/** The release asset for this machine, e.g. postpin-worker-macos-arm64.tar.gz */
export function assetName(platform = process.platform, arch = process.arch): string | null {
	const os = { darwin: "macos", win32: "windows", linux: "linux" }[platform as string];
	if (!os || (arch !== "x64" && arch !== "arm64")) return null;
	return `postpin-worker-${os}-${arch}.${platform === "win32" ? "zip" : "tar.gz"}`;
}

/** Plain releases only: a development server ("0.0.0-dev", a git hash) has none to download */
export const isReleaseVersion = (version: string) =>
	/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(version) && !version.startsWith("0.0.0");

async function download(url: string): Promise<Buffer> {
	const res = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(300_000) });
	if (!res.ok) throw new Error(`${url}: ${res.status} ${res.statusText}`);
	return Buffer.from(await res.arrayBuffer());
}

/** Lines of `sha256sum`: "<hash>  <file>" */
export function checksumOf(sums: string, file: string): string | null {
	for (const line of sums.split("\n")) {
		const [hash, name] = line.trim().split(/\s+\*?/);
		if (name === file && hash) return hash.toLowerCase();
	}
	return null;
}

/** Leftovers of the last update; the old executable can only go once it no longer runs */
export function cleanUpOldFiles(dir = path.dirname(process.execPath)) {
	for (const file of readdirSync(dir)) {
		if (file.endsWith(".old")) rmSync(path.join(dir, file), { force: true });
	}
}

/**
 * Puts release `version` next to the running executable. Throws when there is none for this
 * machine or the download doesn't match its checksum; nothing is replaced then.
 */
export async function installRelease(version: string, dir = path.dirname(process.execPath)) {
	const asset = assetName();
	if (!asset) throw new Error(`No worker release for ${process.platform}-${process.arch}`);
	const base = `${RELEASES}/v${version}`;
	const [archive, sums] = await Promise.all([
		download(`${base}/${asset}`),
		download(`${base}/postpin-worker-SHA256SUMS.txt`).then((b) => b.toString()),
	]);
	const expected = checksumOf(sums, asset);
	const actual = createHash("sha256").update(archive).digest("hex");
	if (!expected || expected !== actual) throw new Error(`${asset} doesn't match its checksum`);

	const work = mkdtempSync(path.join(tmpdir(), "postpin-worker-"));
	try {
		const file = path.join(work, asset);
		writeFileSync(file, archive);
		// tar also unpacks zip files on Windows (bsdtar)
		const out = path.join(work, "out");
		mkdirSync(out);
		const tar = spawnSync("tar", ["-xf", file, "-C", out], { stdio: "inherit" });
		if (tar.status !== 0) throw new Error("Unpacking the update failed");
		const files = readdirSync(out);
		const exe = process.platform === "win32" ? "postpin-worker.exe" : "postpin-worker";
		if (!files.includes(exe)) throw new Error(`The update has no ${exe}`);
		for (const name of files) {
			const target = path.join(dir, name);
			if (existsSync(target)) renameSync(target, `${target}.old`);
			renameSync(path.join(out, name), target);
		}
	} finally {
		rmSync(work, { recursive: true, force: true });
	}
}

/** Starts the updated executable with the same arguments and exits with its exit code */
export function relaunch(): never {
	const child = spawn(process.execPath, process.argv.slice(2), { stdio: "inherit" });
	for (const signal of ["SIGINT", "SIGTERM"] as const) {
		process.on(signal, () => child.kill(signal));
	}
	child.on("exit", (code) => process.exit(code ?? 0));
	// keeps this process around as the child's parent until it exits
	return undefined as never;
}

/** The version a release archive was built from, read from the folder's VERSION file */
export function installedVersion(dir = path.dirname(process.execPath)): string | null {
	try {
		return readFileSync(path.join(dir, "VERSION"), "utf8").trim();
	} catch {
		return null;
	}
}
