import * as http from "node:http";
import type { AddressInfo } from "node:net";
import { Readable } from "node:stream";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { RunnerApi } from "../../src/remote/api.ts";
import { parts, RateLimiter, upload } from "../../src/remote/upload.ts";

/** A bucket that keeps what is PUT to it, by path */
let bucket: http.Server;
let base: string;
const stored = new Map<string, { body: Buffer; headers: http.IncomingHttpHeaders }>();

beforeAll(async () => {
	bucket = http.createServer((req, res) => {
		const chunks: Buffer[] = [];
		req.on("data", (c: Buffer) => chunks.push(c));
		req.on("end", () => {
			stored.set(req.url!, { body: Buffer.concat(chunks), headers: req.headers });
			res.setHeader("ETag", `"etag-${req.url}"`);
			res.end();
		});
	});
	await new Promise<void>((r) => bucket.listen(0, "127.0.0.1", r));
	base = `http://127.0.0.1:${(bucket.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => bucket.close(() => r())));

function api() {
	return {
		uploadUrl: vi.fn(async (_s: string, key: string) => ({ url: `${base}/single/${key}` })),
		multipartStart: vi.fn(async () => ({ uploadId: "u1" })),
		multipartParts: vi.fn(async (_s: string, _k: string, _u: string, numbers: number[]) => ({
			parts: numbers.map((n) => ({ partNumber: n, url: `${base}/part/${n}` })),
		})),
		multipartComplete: vi.fn(async () => {}),
		multipartAbort: vi.fn(async () => {}),
	};
}

describe("parts", () => {
	it("cuts a stream into parts of the given size, the last one shorter", async () => {
		const stream = Readable.from([Buffer.alloc(5, 1), Buffer.alloc(7, 2), Buffer.alloc(1, 3)]);
		const sizes: number[] = [];
		for await (const part of parts(stream, 4)) sizes.push(part.length);
		expect(sizes).toEqual([4, 4, 4, 1]);
	});
});

describe("upload", () => {
	it("stores a buffer with one PUT and its content type", async () => {
		const a = api();
		await upload(
			{ api: a as unknown as RunnerApi, stepId: "s" },
			"m/thumb",
			Buffer.from("png"),
			"image/png",
		);
		expect(stored.get("/single/m/thumb")!.body.toString()).toBe("png");
		expect(stored.get("/single/m/thumb")!.headers["content-type"]).toBe("image/png");
		expect(a.multipartStart).not.toHaveBeenCalled();
	});

	it("stores a short stream with one PUT", async () => {
		const a = api();
		await upload(
			{ api: a as unknown as RunnerApi, stepId: "s", partSize: 8 },
			"m/short",
			Readable.from([Buffer.from("abc")]),
			"video/mp4",
		);
		expect(stored.get("/single/m/short")!.body.toString()).toBe("abc");
		expect(a.multipartStart).not.toHaveBeenCalled();
	});

	it("stores a long stream as a multipart upload with every part's ETag", async () => {
		const a = api();
		const data = Buffer.from("0123456789abcdefghij");
		await upload(
			{ api: a as unknown as RunnerApi, stepId: "s", partSize: 8 },
			"m/proxy",
			Readable.from([data]),
			"video/mp4",
		);
		expect(stored.get("/part/1")!.body.toString()).toBe("01234567");
		expect(stored.get("/part/2")!.body.toString()).toBe("89abcdef");
		expect(stored.get("/part/3")!.body.toString()).toBe("ghij");
		expect(a.multipartComplete).toHaveBeenCalledWith("s", "m/proxy", "u1", [
			{ partNumber: 1, etag: '"etag-/part/1"' },
			{ partNumber: 2, etag: '"etag-/part/2"' },
			{ partNumber: 3, etag: '"etag-/part/3"' },
		]);
	});

	it("aborts the multipart upload when the stream breaks", async () => {
		const a = api();
		const broken = new Readable({ read() {} });
		broken.push(Buffer.alloc(20));
		setTimeout(() => broken.destroy(new Error("ffmpeg died")), 10);
		await expect(
			upload(
				{ api: a as unknown as RunnerApi, stepId: "s", partSize: 8 },
				"m/p",
				broken,
				"video/mp4",
			),
		).rejects.toThrow("ffmpeg died");
		expect(a.multipartAbort).toHaveBeenCalledWith("s", "m/p", "u1");
		expect(a.multipartComplete).not.toHaveBeenCalled();
	});
});

describe("RateLimiter", () => {
	it("doesn't wait without a limit", async () => {
		const started = Date.now();
		await new RateLimiter(0).take(10_000_000);
		expect(Date.now() - started).toBeLessThan(50);
	});

	it("paces bytes beyond the first second's budget", async () => {
		const limiter = new RateLimiter(1000);
		const started = Date.now();
		await limiter.take(1000);
		await limiter.take(300);
		expect(Date.now() - started).toBeGreaterThanOrEqual(250);
	});
});
