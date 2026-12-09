// What a remote worker's machine can do: the H.264 encoders that actually work (a driver may be
// missing even when ffmpeg knows the encoder), how many media it takes at once, and where the
// system's CA certificates are for ffmpeg's https.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import * as os from "node:os";
import { H264_ENCODERS, type H264Encoder } from "@postpin-io/shared/media/hls";

/** Hardware encoders worth trying on each platform, best first */
const HARDWARE: Partial<Record<NodeJS.Platform, H264Encoder[]>> = {
	darwin: ["h264_videotoolbox"],
	win32: ["h264_nvenc"],
	linux: ["h264_nvenc"],
};

/** Encodes a few frames of a generated picture; false when the encoder fails */
export function encoderWorks(ffmpegPath: string, encoder: H264Encoder): Promise<boolean> {
	return new Promise((resolve) => {
		const proc = spawn(
			ffmpegPath,
			[
				"-hide_banner",
				"-nostdin",
				"-filter_complex",
				// no -f lavfi: our own ffmpeg build leaves the input devices out
				"color=c=gray:s=320x240:r=25:d=0.4,format=yuv420p[v]",
				"-map",
				"[v]",
				"-c:v",
				encoder,
				"-f",
				"null",
				"-",
			],
			{ stdio: "ignore" },
		);
		const timer = setTimeout(() => proc.kill("SIGKILL"), 15_000);
		proc.on("error", () => resolve(false));
		proc.on("close", (code) => {
			clearTimeout(timer);
			resolve(code === 0);
		});
	});
}

/** The H.264 encoders that work here, hardware first; libx264 always comes last */
export async function detectEncoders(
	ffmpegPath: string,
	platform: NodeJS.Platform = process.platform,
): Promise<H264Encoder[]> {
	const candidates = (HARDWARE[platform] ?? []).filter((e) => H264_ENCODERS.includes(e));
	const working: H264Encoder[] = [];
	for (const encoder of candidates) {
		if (await encoderWorks(ffmpegPath, encoder)) working.push(encoder);
	}
	return [...working, "libx264"];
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
