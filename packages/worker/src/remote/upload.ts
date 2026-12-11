// Stores a step's files through presigned URLs: small ones with one PUT, a proxy that is still
// being encoded in 32 MiB parts as a multipart upload. S3 wants a Content-Length for every PUT, so
// each part is buffered; with the bandwidth limit the bytes are paced while they are sent.
import * as http from "node:http";
import * as https from "node:https";
import type { Readable } from "node:stream";
import { RunnerApi } from "./api.ts";

/** Parts of a file whose size isn't known yet: ~31 GiB at 1000 parts, Scaleway's limit */
export const PART_SIZE = 32 * 1024 * 1024;
/** Part URLs asked for at once */
const PART_URL_BATCH = 20;
const PUT_ATTEMPTS = 4;
const SLICE = 64 * 1024;

/** Paces bytes to a rate; shared by everything a worker uploads at once */
export class RateLimiter {
	private available: number;
	private last = Date.now();

	/** `bytesPerSecond` 0 or less: no limit */
	constructor(public bytesPerSecond: number) {
		this.available = bytesPerSecond;
	}

	async take(bytes: number): Promise<void> {
		while (this.bytesPerSecond > 0) {
			const now = Date.now();
			this.available = Math.min(
				this.bytesPerSecond,
				this.available + ((now - this.last) / 1000) * this.bytesPerSecond,
			);
			this.last = now;
			if (this.available >= bytes || this.available >= this.bytesPerSecond) {
				this.available -= bytes;
				return;
			}
			const wait = ((bytes - this.available) / this.bytesPerSecond) * 1000;
			await new Promise((resolve) => setTimeout(resolve, Math.min(wait, 1000)));
		}
	}
}

/** PUTs `body` to a presigned URL; returns the ETag */
export function put(
	url: string,
	body: Buffer,
	headers: Record<string, string>,
	limiter?: RateLimiter,
): Promise<string> {
	return new Promise((resolve, reject) => {
		const target = new URL(url);
		const request = (target.protocol === "https:" ? https : http).request(
			target,
			{
				method: "PUT",
				headers: { ...headers, "Content-Length": String(body.length) },
				timeout: 120_000,
			},
			(res) => {
				const chunks: Buffer[] = [];
				res.on("data", (c: Buffer) => chunks.push(c));
				res.on("end", () => {
					if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
						resolve(String(res.headers.etag ?? ""));
					} else {
						const text = Buffer.concat(chunks).toString().slice(0, 500);
						reject(new Error(`Upload failed with ${res.statusCode}: ${text}`));
					}
				});
				res.on("error", reject);
			},
		);
		request.on("timeout", () => request.destroy(new Error("Upload timed out")));
		request.on("error", reject);
		void (async () => {
			for (let offset = 0; offset < body.length; offset += SLICE) {
				const slice = body.subarray(offset, offset + SLICE);
				await limiter?.take(slice.length);
				if (!request.write(slice)) {
					await new Promise<void>((r) => request.once("drain", () => r()));
				}
			}
			request.end();
		})().catch((err: unknown) => request.destroy(err as Error));
	});
}

async function withRetries<T>(what: () => Promise<T>): Promise<T> {
	for (let attempt = 1; ; attempt++) {
		try {
			return await what();
		} catch (err) {
			if (attempt >= PUT_ATTEMPTS) throw err;
			await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** attempt));
		}
	}
}

/** Reads a stream in parts of `size` bytes; the last one may be shorter */
export async function* parts(stream: Readable, size = PART_SIZE): AsyncGenerator<Buffer> {
	let pending: Buffer[] = [];
	let length = 0;
	for await (const chunk of stream as AsyncIterable<Buffer>) {
		pending.push(chunk);
		length += chunk.length;
		while (length >= size) {
			const all = Buffer.concat(pending);
			yield all.subarray(0, size);
			pending = [all.subarray(size)];
			length -= size;
		}
	}
	if (length > 0) yield Buffer.concat(pending);
}

export interface UploadOptions {
	api: RunnerApi;
	stepId: string;
	limiter?: RateLimiter;
	partSize?: number;
}

/** Stores one output file of a step */
export async function upload(
	{ api, stepId, limiter, partSize = PART_SIZE }: UploadOptions,
	key: string,
	body: Readable | Buffer,
	contentType: string,
): Promise<void> {
	const single = async (buffer: Buffer) => {
		const { url } = await api.uploadUrl(stepId, key, contentType);
		await withRetries(() => put(url, buffer, { "Content-Type": contentType }, limiter));
	};
	if (Buffer.isBuffer(body)) return single(body);

	const reader = parts(body, partSize)[Symbol.asyncIterator]();
	const first = await reader.next();
	if (first.done) return single(Buffer.alloc(0));
	const second = await reader.next();
	if (second.done) return single(first.value);

	const { uploadId } = await api.multipartStart(stepId, key, contentType);
	const done: { partNumber: number; etag: string }[] = [];
	let urls = new Map<number, string>();
	const urlFor = async (partNumber: number) => {
		if (!urls.has(partNumber)) {
			const numbers = Array.from({ length: PART_URL_BATCH }, (_, i) => partNumber + i);
			const { parts } = await api.multipartParts(stepId, key, uploadId, numbers);
			urls = new Map(parts.map((p) => [p.partNumber, p.url]));
		}
		return urls.get(partNumber)!;
	};
	const send = async (partNumber: number, buffer: Buffer) => {
		const url = await urlFor(partNumber);
		const etag = await withRetries(() => put(url, buffer, {}, limiter));
		done.push({ partNumber, etag });
	};
	try {
		await send(1, first.value);
		await send(2, second.value);
		let partNumber = 3;
		for (let next = await reader.next(); !next.done; next = await reader.next()) {
			await send(partNumber++, next.value);
		}
		await api.multipartComplete(stepId, key, uploadId, done);
	} catch (err) {
		// drain ffmpeg's output, so it doesn't block forever on a full pipe
		body.resume();
		await api.multipartAbort(stepId, key, uploadId).catch(() => {});
		throw err;
	}
}
