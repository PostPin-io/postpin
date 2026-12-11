import { chmodSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { vaapiDevice } from "../../src/lib/ffmpeg.ts";
import {
	defaultConcurrency,
	detectEncoders,
	errorLines,
	openProblem,
	tlsArgs,
	windowsGpus,
} from "../../src/remote/machine.ts";
import { assetName, checksumOf, isReleaseVersion } from "../../src/remote/update.ts";

describe("tlsArgs", () => {
	it("checks certificates with the system store on macOS and Windows", () => {
		expect(tlsArgs("darwin")).toEqual(["-tls_verify", "1"]);
		expect(tlsArgs("win32")).toEqual(["-tls_verify", "1"]);
	});

	it("passes the distribution's CA file on Linux", () => {
		const exists = (f: string) => f === "/etc/pki/tls/certs/ca-bundle.crt";
		const saved = process.env["SSL_CERT_FILE"];
		delete process.env["SSL_CERT_FILE"];
		expect(tlsArgs("linux", exists)).toEqual([
			"-tls_verify",
			"1",
			"-ca_file",
			"/etc/pki/tls/certs/ca-bundle.crt",
		]);
		if (saved !== undefined) process.env["SSL_CERT_FILE"] = saved;
	});
});

describe("defaultConcurrency", () => {
	it("takes one media at a time with x264 on a normal machine", () => {
		expect(defaultConcurrency(["libx264"], 8)).toBe(1);
		expect(defaultConcurrency(["libx264"], 64)).toBe(4);
	});

	it("takes at least two with a hardware encoder", () => {
		expect(defaultConcurrency(["h264_videotoolbox", "libx264"], 8)).toBe(2);
	});
});

describe("detectEncoders", () => {
	it("tries NVENC, AMF and QSV on Windows and takes those that work", async () => {
		const tried: string[] = [];
		const { encoders } = await detectEncoders(
			"ffmpeg.exe",
			"win32",
			() => [],
			async (_, encoder) => {
				tried.push(encoder);
				return encoder === "h264_qsv" ? { works: true } : { works: false, error: "no driver" };
			},
		);
		expect(tried).toEqual(["h264_nvenc", "h264_amf", "h264_qsv"]);
		expect(encoders).toEqual(["h264_qsv", "libx264"]);
	});

	it("uses the first render node VAAPI works on, after NVENC, and keeps every attempt", async () => {
		const tried: string[] = [];
		const { encoders, attempts } = await detectEncoders(
			"ffmpeg",
			"linux",
			() => ["/dev/dri/renderD128", "/dev/dri/renderD129"],
			async (_, encoder, device) => {
				tried.push(device ? `${encoder}@${device}` : encoder);
				return encoder === "h264_nvenc" || device === "/dev/dri/renderD129"
					? { works: true }
					: { works: false, error: "no VA display" };
			},
		);
		expect(encoders).toEqual(["h264_nvenc", "h264_vaapi", "libx264"]);
		expect(tried).toEqual([
			"h264_nvenc",
			"h264_vaapi@/dev/dri/renderD128",
			"h264_vaapi@/dev/dri/renderD129",
		]);
		expect(attempts).toEqual([
			{ encoder: "h264_nvenc", works: true },
			{
				encoder: "h264_vaapi",
				device: "/dev/dri/renderD128",
				works: false,
				error: "no VA display",
			},
			{ encoder: "h264_vaapi", device: "/dev/dri/renderD129", works: true },
		]);
		expect(vaapiDevice()).toBe("/dev/dri/renderD129");
	});

	it("says so when there is no render node for VAAPI", async () => {
		const { encoders, attempts } = await detectEncoders(
			"ffmpeg",
			"linux",
			() => [],
			async () => ({ works: false, error: "Cannot load libcuda.so.1" }),
		);
		expect(encoders).toEqual(["libx264"]);
		expect(attempts.map((a) => a.error)).toEqual([
			"Cannot load libcuda.so.1",
			"no render node in /dev/dri",
		]);
	});
});

describe("errorLines", () => {
	it("keeps ffmpeg's first lines that say what's wrong, without addresses", () => {
		const stderr = [
			"Stream mapping:",
			"  format:default -> Stream #0:0 (h264_nvenc)",
			"[h264_nvenc @ 0x2b2f2050] Cannot load libcuda.so.1",
			"[vost#0:0/h264_nvenc @ 0x2b2f1a10] [enc:h264_nvenc @ 0x2b2f1fb0] Error while opening encoder - maybe incorrect parameters such as bit_rate, rate, width or height.",
			"[fc#0 @ 0x2b2ef5a0] Error sending frames to consumers: Operation not permitted",
			"[fc#0 @ 0x2b2ef5a0] Terminating thread with error: Operation not permitted",
			"[out#0/null @ 0x2b2f1150] Nothing was written into output file, because at least one of its streams received no packets.",
			"frame=    0 fps=0.0 q=0.0 Lsize=       0KiB time=N/A bitrate=N/A speed=N/A",
			"Conversion failed!",
		].join("\n");
		expect(errorLines(stderr)).toBe(
			"[h264_nvenc] Cannot load libcuda.so.1 / [vost#0:0/h264_nvenc] [enc:h264_nvenc] Error while opening encoder - maybe incorrect parameters such as bit_rate, rate, width or height.",
		);
	});
});

describe("openProblem", () => {
	it("is null for a node it can open, and says why it can't", () => {
		const dir = mkdtempSync(path.join(tmpdir(), "open-problem-"));
		try {
			const node = path.join(dir, "renderD128");
			writeFileSync(node, "");
			expect(openProblem(node)).toBeNull();
			expect(openProblem(path.join(dir, "renderD129"))).toBe(
				`cannot open ${path.join(dir, "renderD129")}: ENOENT`,
			);
			chmodSync(node, 0o000);
			// root opens anything
			if (process.getuid?.() !== 0) {
				expect(openProblem(node)).toContain(`no permission (runs as uid ${process.getuid!()}`);
				expect(openProblem(node, -1)).toContain(`add --group-add ${statSync(node).gid}`);
				// in a user namespace the node's group shows as the unmapped one
				expect(openProblem(node, statSync(node).gid)).toContain(
					"run the container with --user root",
				);
			}
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe("updates", () => {
	it("names the release archive per platform", () => {
		expect(assetName("darwin", "arm64")).toBe("postpin-worker-macos-arm64.tar.gz");
		expect(assetName("win32", "x64")).toBe("postpin-worker-windows-x64.zip");
		expect(assetName("linux", "ia32")).toBeNull();
	});

	it("reads a file's hash from sha256sum's output", () => {
		const sums =
			"abc123  postpin-worker-linux-x64.tar.gz\nDEF456 *postpin-worker-windows-x64.zip\n";
		expect(checksumOf(sums, "postpin-worker-windows-x64.zip")).toBe("def456");
		expect(checksumOf(sums, "postpin-worker-linux-x64.tar.gz")).toBe("abc123");
		expect(checksumOf(sums, "other")).toBeNull();
	});

	it("only updates to releases", () => {
		expect(isReleaseVersion("1.4.0")).toBe(true);
		expect(isReleaseVersion("1.4.0-beta.2")).toBe(true);
		expect(isReleaseVersion("0.0.0-dev")).toBe(false);
		expect(isReleaseVersion("dev")).toBe(false);
	});
});

describe("windowsGpus", () => {
	it("lists the adapters PowerShell names, none when it fails", () => {
		expect(windowsGpus(() => "AMD Radeon(TM) Graphics\r\nIntel(R) UHD Graphics 770\r\n")).toEqual([
			"AMD Radeon(TM) Graphics",
			"Intel(R) UHD Graphics 770",
		]);
		expect(windowsGpus(() => null)).toEqual([]);
	});
});
