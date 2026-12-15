// Builds the postpin-worker binary for the machine it runs on: a Node single executable with the
// headless worker, next to our ffmpeg/ffprobe, packed for the release:
//   release/postpin-worker-<os>-<arch>.tar.gz   (.zip on Windows)
// POSTPIN_VERSION sets the version (the release tag), FFMPEG_DIR takes a local ffmpeg build (see
// tools/ffmpeg/fetch.mjs). On macOS, MAC_SIGN_IDENTITY signs with the hardened runtime; without it
// the binary is signed ad hoc, as macOS needs some signature to run it.
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const WORKER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = path.resolve(WORKER, "../..");
const OS = { darwin: "macos", win32: "windows", linux: "linux" }[process.platform];
const name = `postpin-worker-${OS}-${process.arch}`;
const exe = process.platform === "win32" ? ".exe" : "";
const stage = path.join(WORKER, "release", name);
const version = process.env.POSTPIN_VERSION;

function run(cmd, args, opts = {}) {
	const res = spawnSync(cmd, args, { stdio: "inherit", cwd: WORKER, ...opts });
	if (res.status !== 0) throw new Error(`${cmd} ${args.join(" ")} failed`);
}

rmSync(stage, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });

run(process.execPath, ["build.mjs"]);

const seaConfig = path.join(WORKER, "dist", "sea-config.json");
writeFileSync(
	seaConfig,
	JSON.stringify({
		main: "dist/headless.cjs",
		output: path.join(stage, `postpin-worker${exe}`),
		disableExperimentalSEAWarning: true,
		useCodeCache: false,
		useSnapshot: false,
	}),
);
run(process.execPath, ["--build-sea", seaConfig]);

const fetchTarget = {
	macos: "macos-universal",
	windows: "windows-x64",
	linux: `linux-${process.arch}`,
}[OS];
run(process.execPath, [path.join(ROOT, "tools/ffmpeg/fetch.mjs"), fetchTarget, stage]);
// ffmpeg's license and build configuration keep their names apart from the worker's
for (const [from, to] of [
	["LICENSE.md", "FFMPEG-LICENSE.md"],
	["BUILDCONF.txt", "FFMPEG-BUILDCONF.txt"],
]) {
	copyFileSync(path.join(stage, from), path.join(stage, to));
	rmSync(path.join(stage, from));
}
if (version) writeFileSync(path.join(stage, "VERSION"), `${version}\n`);

if (process.platform === "darwin") {
	const binary = path.join(stage, "postpin-worker");
	const identity = process.env.MAC_SIGN_IDENTITY;
	if (identity) {
		// Node's JIT needs these under the hardened runtime
		run("codesign", [
			"--force",
			"--options",
			"runtime",
			"--timestamp",
			"--entitlements",
			path.join(WORKER, "scripts", "entitlements.plist"),
			"--sign",
			identity,
			binary,
		]);
	} else {
		run("codesign", ["--force", "--sign", "-", binary]);
	}
}

// the binary itself answers
run(path.join(stage, `postpin-worker${exe}`), ["--version"]);

const out = path.join(WORKER, "release");
if (process.platform === "win32") {
	const zip = path.join(out, `${name}.zip`);
	rmSync(zip, { force: true });
	// Windows' own bsdtar writes zip files
	run(path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe"), [
		"-a",
		"-c",
		"-f",
		zip,
		"-C",
		stage,
		".",
	]);
} else {
	run("tar", ["-czf", path.join(out, `${name}.tar.gz`), "-C", stage, "."]);
}
console.log(`build-binary: ${out}/${name}${process.platform === "win32" ? ".zip" : ".tar.gz"}`);
