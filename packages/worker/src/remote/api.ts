// The runner API (/api/v1/worker) from the worker's side. Plain fetch, so the headless worker and
// PostPin Desktop need no generated client. See the server's WorkerController.
import type {
	WorkerHello,
	WorkerHelloResponse,
	WorkerPoll,
	WorkerPollResponse,
} from "@postpin-io/shared/processing";
import type { SourceRef } from "../executor/steps.ts";

/** How the worker signs in: a worker key, or PostPin Desktop's session */
export type WorkerAuth = { key: string } | { token: () => Promise<string> };

export class RunnerApiError extends Error {
	constructor(
		readonly status: number,
		message: string,
	) {
		super(message);
		this.name = "RunnerApiError";
	}
}

/** Network errors and 5xx are worth another try, 4xx are not */
export const isRetryable = (err: unknown) =>
	!(err instanceof RunnerApiError) || err.status >= 500 || err.status === 429;

export class RunnerApi {
	private readonly base: string;

	constructor(
		serverUrl: string,
		private readonly auth: WorkerAuth,
		private readonly workerId: string,
		private readonly fetchImpl: typeof fetch = fetch,
	) {
		this.base = `${serverUrl.replace(/\/+$/, "")}/api/v1/worker`;
	}

	private async call<T>(path: string, body: unknown): Promise<T> {
		const bearer = "key" in this.auth ? this.auth.key : await this.auth.token();
		const res = await this.fetchImpl(`${this.base}/${path}`, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Authorization: `Bearer ${bearer}`,
				"X-PostPin-Worker": this.workerId,
			},
			body: JSON.stringify(body),
			signal: AbortSignal.timeout(60_000),
		});
		if (!res.ok) {
			const text = await res.text().catch(() => "");
			let message = text;
			try {
				message = (JSON.parse(text) as { message?: string }).message ?? text;
			} catch {
				// not JSON
			}
			throw new RunnerApiError(res.status, message || `${res.status} ${res.statusText}`);
		}
		if (res.status === 204) return undefined as T;
		const text = await res.text();
		return (text ? JSON.parse(text) : undefined) as T;
	}

	hello(body: WorkerHello) {
		return this.call<WorkerHelloResponse>("hello", body);
	}

	poll(body: WorkerPoll) {
		return this.call<WorkerPollResponse>("poll", body);
	}

	start(stepId: string) {
		return this.call<void>(`steps/${stepId}/start`, {});
	}

	source(stepId: string, source: SourceRef) {
		return this.call<{ url: string }>(`steps/${stepId}/source`, { source });
	}

	uploadUrl(stepId: string, key: string, contentType: string) {
		return this.call<{ url: string }>(`steps/${stepId}/upload`, { key, contentType });
	}

	multipartStart(stepId: string, key: string, contentType: string) {
		return this.call<{ uploadId: string }>(`steps/${stepId}/multipart`, { key, contentType });
	}

	multipartParts(stepId: string, key: string, uploadId: string, partNumbers: number[]) {
		return this.call<{ parts: { partNumber: number; url: string }[] }>(
			`steps/${stepId}/multipart/parts`,
			{ key, uploadId, partNumbers },
		);
	}

	multipartComplete(
		stepId: string,
		key: string,
		uploadId: string,
		parts: { partNumber: number; etag: string }[],
	) {
		return this.call<void>(`steps/${stepId}/multipart/complete`, { key, uploadId, parts });
	}

	multipartAbort(stepId: string, key: string, uploadId: string) {
		return this.call<void>(`steps/${stepId}/multipart/abort`, { key, uploadId });
	}

	complete(stepId: string, result: unknown) {
		return this.call<void>(`steps/${stepId}/complete`, { result });
	}

	fail(stepId: string, error: string) {
		return this.call<void>(`steps/${stepId}/fail`, { error });
	}
}
