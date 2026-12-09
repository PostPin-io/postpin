import { describe, expect, it } from "vitest";
import { defaultConcurrency, tlsArgs } from "../../src/remote/machine.ts";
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
