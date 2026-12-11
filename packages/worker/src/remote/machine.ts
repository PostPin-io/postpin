// What a remote worker's machine can do: the H.264 encoders that actually work (a driver may be
// missing even when ffmpeg knows the encoder), how many media it takes at once, and where the
// system's CA certificates are for ffmpeg's https.
import { spawn, spawnSync } from "node:child_process";
import {
	closeSync,
	existsSync,
	openSync,
	readFileSync,
	readdirSync,
	realpathSync,
	statSync,
} from "node:fs";
import * as os from "node:os";
import {
	encoderArgs,
	encoderLevel,
	encoderPixelFormat,
	H264_ENCODERS,
	type H264Encoder,
} from "@postpin-io/shared/media/hls";
import type { EncoderAttempt, WorkerDiagnostics } from "@postpin-io/shared/processing";
import { configureFfmpeg } from "../lib/ffmpeg.ts";

/** Hardware encoders worth trying on each platform, best first */
const HARDWARE: Partial<Record<NodeJS.Platform, H264Encoder[]>> = {
	darwin: ["h264_videotoolbox"],
	// AMF needs an AMD driver, QSV an Intel one; a machine with several GPUs takes the first that works
	win32: ["h264_nvenc", "h264_amf", "h264_qsv"],
	linux: ["h264_nvenc", "h264_vaapi"],
};

/** The GPUs' render nodes, e.g. /dev/dri/renderD128, where VAAPI encodes */
export function renderNodes(dir = "/dev/dri"): string[] {
	try {
		return readdirSync(dir)
			.filter((name) => /^renderD\d+$/.test(name))
			.sort()
			.map((name) => `${dir}/${name}`);
	} catch {
		return [];
	}
}

/** Whether an encoder works, and ffmpeg's last lines when it doesn't */
export interface EncoderCheck {
	works: boolean;
	error?: string;
}

/** ffmpeg's follow-up errors and progress, which come after the line that says what's wrong */
const NOISE =
	/^(Stream mapping:|Stream #|frame=|Conversion failed!|Press \[q\])|Terminating thread|Task finished with error|Error sending frames|Nothing was written|Could not open encoder before EOF|Error while filtering/;

/**
 * ffmpeg's first lines that say what's wrong, e.g. "[h264_nvenc] Cannot load libcuda.so.1",
 * without the addresses in `[h264_nvenc @ 0x…]`
 */
export function errorLines(stderr: string, lines = 2) {
	const kept = stderr
		.split(/\r?\n/)
		.map((line) => line.replace(/ @ 0x[0-9a-f]+\]/g, "]").trim())
		.filter((line) => line && !/^\S+ -> /.test(line) && !NOISE.test(line));
	return kept.slice(0, lines).join(" / ").slice(0, 300);
}

/** The group id a user namespace shows for host groups it doesn't map, usually 65534 (nogroup) */
function overflowGid() {
	return Number(read("/proc/sys/kernel/overflowgid") ?? 65534);
}

/**
 * Why this process can't open a render node, null when it can. Without permission it names the
 * node's group, which a container gets with --group-add. In a user namespace (rootless Docker,
 * userns-remap) the host's render group isn't mapped and the node shows as nogroup: there only
 * root in the container, which is the host user in rootless Docker, can open it.
 */
export function openProblem(device: string, unmappedGid = overflowGid()): string | null {
	try {
		closeSync(openSync(device, "r+"));
		return null;
	} catch (err) {
		const code = (err as NodeJS.ErrnoException).code ?? String(err);
		if (code !== "EACCES" && code !== "EPERM") return `cannot open ${device}: ${code}`;
		let gid: number | null = null;
		try {
			gid = statSync(device).gid;
		} catch {
			// the error above says enough
		}
		const groups = process.getgroups?.().join(",") ?? "?";
		const who = `runs as uid ${process.getuid?.() ?? "?"}, groups ${groups}`;
		if (gid === unmappedGid) {
			return (
				`cannot open ${device}: no permission (${who}; the node belongs to no group in here, ` +
				`so Docker runs rootless or with userns-remap: run the container with --user root)`
			);
		}
		const fix = gid === null ? "" : `; the node belongs to group ${gid}, add --group-add ${gid}`;
		return `cannot open ${device}: no permission (${who}${fix})`;
	}
}

/** The test picture's size */
const TEST = { width: 320, height: 240 };

/**
 * Encodes a few frames of a generated picture to see whether the encoder works here, with the
 * options the proxies get. h264_vaapi needs the render node to encode on.
 */
export function encoderWorks(
	ffmpegPath: string,
	encoder: H264Encoder,
	vaapiDevice?: string,
): Promise<EncoderCheck> {
	const vaapi = encoder === "h264_vaapi";
	if (vaapi && !vaapiDevice) return Promise.resolve({ works: false, error: "no render node" });
	// ffmpeg only says "No VA display found" when it can't open the node, e.g. without the group
	const unopenable = vaapi ? openProblem(vaapiDevice!) : null;
	if (unopenable) return Promise.resolve({ works: false, error: unopenable });
	return new Promise((resolve) => {
		const proc = spawn(
			ffmpegPath,
			[
				"-hide_banner",
				"-nostdin",
				...(vaapi ? ["-init_hw_device", `vaapi=va:${vaapiDevice}`, "-filter_hw_device", "va"] : []),
				"-filter_complex",
				// no -f lavfi: our own ffmpeg build leaves the input devices out
				`color=c=gray:s=${TEST.width}x${TEST.height}:r=25:d=0.4,` +
					(vaapi ? "format=nv12,hwupload[v]" : `format=${encoderPixelFormat(encoder)}[v]`),
				"-map",
				"[v]",
				...encoderArgs(encoder),
				"-profile:v",
				"high",
				"-level:v",
				encoderLevel(encoder, TEST),
				"-bf",
				"0",
				"-b:v",
				"1000000",
				"-maxrate",
				"1500000",
				"-bufsize",
				"2000000",
				"-f",
				"null",
				"-",
			],
			{ stdio: ["ignore", "ignore", "pipe"] },
		);
		let stderr = "";
		proc.stderr.on("data", (chunk: Buffer) => {
			stderr = (stderr + chunk.toString()).slice(-4000);
		});
		const timer = setTimeout(() => proc.kill("SIGKILL"), 15_000);
		proc.on("error", (err) => resolve({ works: false, error: err.message }));
		proc.on("close", (code, signal) => {
			clearTimeout(timer);
			if (code === 0) resolve({ works: true });
			else
				resolve({
					works: false,
					error: errorLines(stderr) || `ffmpeg ended with ${code ?? signal}`,
				});
		});
	});
}

export interface DetectedEncoders {
	/** the H.264 encoders that work here, hardware first; libx264 always comes last */
	encoders: H264Encoder[];
	/** every hardware encoder tried, for the diagnostics */
	attempts: EncoderAttempt[];
}

/**
 * Tries the platform's hardware encoders. With VAAPI, ffmpeg is pointed at the first render node
 * it works on (a machine may have an NVIDIA card and an integrated GPU, only some of them with a
 * VA driver).
 */
export async function detectEncoders(
	ffmpegPath: string,
	platform: NodeJS.Platform = process.platform,
	nodes: () => string[] = renderNodes,
	works: typeof encoderWorks = encoderWorks,
): Promise<DetectedEncoders> {
	const candidates = (HARDWARE[platform] ?? []).filter((e) => H264_ENCODERS.includes(e));
	const encoders: H264Encoder[] = [];
	const attempts: EncoderAttempt[] = [];
	for (const encoder of candidates) {
		if (encoder !== "h264_vaapi") {
			const check = await works(ffmpegPath, encoder);
			attempts.push({ encoder, ...check });
			if (check.works) encoders.push(encoder);
			continue;
		}
		const devices = nodes();
		if (devices.length === 0)
			attempts.push({ encoder, works: false, error: "no render node in /dev/dri" });
		for (const device of devices) {
			const check = await works(ffmpegPath, encoder, device);
			attempts.push({ encoder, device, ...check });
			if (!check.works) continue;
			configureFfmpeg({ vaapiDevice: device });
			encoders.push(encoder);
			break;
		}
	}
	return { encoders: [...encoders, "libx264"], attempts };
}

const read = (file: string) => {
	try {
		return readFileSync(file, "utf8").trim();
	} catch {
		return null;
	}
};

const run = (command: string, args: string[]) => {
	const result = spawnSync(command, args, { encoding: "utf8", timeout: 5_000 });
	return result.status === 0 ? result.stdout.trim() : null;
};

/** e.g. Debian GNU/Linux 13 (trixie), macOS 15.4, Windows 11 Pro */
function osName() {
	if (process.platform === "linux") {
		const pretty = read("/etc/os-release")?.match(/^PRETTY_NAME="?([^"\n]*)"?$/m)?.[1];
		return `${pretty ?? "Linux"}, kernel ${os.release()}`;
	}
	if (process.platform === "darwin") {
		const version = run("sw_vers", ["-productVersion"]);
		return version ? `macOS ${version}` : `macOS (Darwin ${os.release()})`;
	}
	return `${os.version()} ${os.release()}`;
}

/** Linux: the NVIDIA driver and each render node with its kernel driver, e.g. renderD128 (amdgpu) */
export function linuxGpus(sys = "/sys/class/drm", proc = "/proc/driver/nvidia/version") {
	const gpus: string[] = [];
	const nvidia = read(proc)?.match(/Kernel Module\s+(?:for \S+\s+)?([\d.]+)/)?.[1];
	if (nvidia) gpus.push(`NVIDIA driver ${nvidia}`);
	for (const node of renderNodes()) {
		const name = node.split("/").pop()!;
		let driver: string | null = null;
		try {
			driver = realpathSync(`${sys}/${name}/device/driver`).split("/").pop() ?? null;
		} catch {
			// no sysfs, e.g. in a container without it
		}
		gpus.push(driver ? `${node} (${driver})` : node);
	}
	return gpus;
}

/** Windows: the graphics adapters' names, e.g. AMD Radeon(TM) Graphics */
export function windowsGpus(
	query = () =>
		run("powershell.exe", [
			"-NoProfile",
			"-NonInteractive",
			"-Command",
			"(Get-CimInstance Win32_VideoController).Name",
		]),
) {
	return (query() ?? "")
		.split(/\r?\n/)
		.map((name) => name.trim())
		.filter(Boolean);
}

/** What the machine is, for the lists of workers on the server */
export function machineDiagnostics(
	ffmpegPath: string,
	runtime: WorkerDiagnostics["runtime"],
	attempts: EncoderAttempt[],
): WorkerDiagnostics {
	const ffmpegVersion = run(ffmpegPath, ["-hide_banner", "-version"])?.match(
		/^ffmpeg version (\S+)/,
	)?.[1];
	return {
		runtime,
		os: osName(),
		arch: process.arch,
		cpu: os.cpus()[0]?.model.trim() ?? "unknown",
		cores: os.availableParallelism(),
		memory: os.totalmem(),
		ffmpeg: ffmpegVersion ?? "unknown",
		gpus:
			process.platform === "linux"
				? linuxGpus()
				: process.platform === "win32"
					? windowsGpus()
					: [],
		hardware: attempts,
	};
}

/**
 * How many media at once. x264 already uses every core for one transcode, so more only helps on
 * big machines; a hardware encoder leaves the CPU free for a second one.
 */
export function defaultConcurrency(encoders: H264Encoder[], cores = os.availableParallelism()) {
	const cpu = Math.max(1, Math.min(4, Math.floor(cores / 8)));
	return encoders[0] !== "libx264" ? Math.max(2, cpu) : cpu;
}

/** CA bundles of the common Linux distributions (Debian/Ubuntu/Alpine, Fedora/RHEL, openSUSE) */
const CA_FILES = [
	"/etc/ssl/certs/ca-certificates.crt",
	"/etc/pki/tls/certs/ca-bundle.crt",
	"/etc/ssl/ca-bundle.pem",
	"/etc/ssl/cert.pem",
];

/**
 * ffmpeg doesn't check certificates unless told to. macOS and Windows builds use the system's
 * store, the Linux ones (mbedTLS, OpenSSL) need the CA file.
 */
export function tlsArgs(platform: NodeJS.Platform = process.platform, exists = existsSync) {
	const args = ["-tls_verify", "1"];
	if (platform !== "linux") return args;
	const caFile = process.env["SSL_CERT_FILE"] ?? CA_FILES.find((f) => exists(f));
	return caFile ? [...args, "-ca_file", caFile] : args;
}

/** e.g. darwin-arm64; the Docker image adds "docker-" */
export function platformName() {
	const base = `${process.platform}-${process.arch}`;
	return process.env["POSTPIN_DOCKER"] ? `docker-${base}` : base;
}
