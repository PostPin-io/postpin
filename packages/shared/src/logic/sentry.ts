import { randomUUID } from "node:crypto";
import { stackPositions, type StackReport } from "./stack-report.ts";

// Match the deployed SvelteKit server, bundled worker, and source-mapped workspace modules.
// Do not forward node_modules, arbitrary local files or the directory containing the checkout.
function serverBundle(path: string) {
	if (path.includes("node_modules/")) return;
	return /\/(?:build\/server\/(?:chunks|entries)|(?:postpin|worker|shared)\/src|worker\/dist)\/(?:[\w().+-]+\/)*([\w.+-]{1,80}\.[cm]?[jt]s)$/.exec(
		path,
	)?.[1];
}

// Use only the envelope protocol. An SDK's automatic context, breadcrumbs and HTTP integrations
// would collect more than the fields allowed here. The DSN is exclusively server configuration.
export function createSentry(dsn: string | undefined) {
	if (!dsn) return;
	const url = new URL(dsn);
	const project = /^(\/(?:[\w.-]+\/)*)(\d+)$/.exec(url.pathname);
	if (
		url.protocol !== "https:" ||
		!/^[a-zA-Z0-9_-]+$/.test(url.username) ||
		url.password ||
		!project ||
		url.search ||
		url.hash
	)
		throw new Error("Expected an HTTPS Sentry project DSN");
	const endpoint =
		url.origin +
		project[1] +
		"api/" +
		project[2] +
		"/envelope/?sentry_version=7&sentry_key=" +
		url.username;
	let reset = 0;
	let remaining = 0;

	function send({ product, release, kind, frames }: StackReport) {
		// Cap each process independently. Public client reports have their own budget.
		if (Date.now() >= reset) {
			reset = Date.now() + 60_000;
			remaining = 60;
		}
		if (remaining <= 0) return;
		remaining--;
		const event_id = randomUUID().replaceAll("-", "");
		const event = {
			event_id,
			platform: "javascript",
			level: "error",
			release: "postpin-" + product + "@" + release,
			tags: { product },
			fingerprint: [product, release, kind, ...frames.slice(0, 3).map((f) => f.join(":"))],
			exception: {
				values: [
					{
						type: kind,
						stacktrace: {
							frames: frames
								.toReversed()
								.map(([filename, lineno, colno]) => ({ filename, lineno, colno, in_app: true })),
						},
					},
				],
			},
		};
		const body = [
			JSON.stringify({ event_id }),
			JSON.stringify({ type: "event" }),
			JSON.stringify(event),
			"",
		].join("\n");
		void fetch(endpoint, {
			method: "POST",
			headers: { "Content-Type": "application/x-sentry-envelope" },
			body,
			redirect: "error",
			signal: AbortSignal.timeout(3000),
		})
			.then((response) => response.body?.cancel())
			.catch(() => {});
	}

	function capture(error: unknown, product: "server" | "worker", release: string) {
		try {
			const positions = stackPositions(error, serverBundle);
			if (positions) send({ product, release, ...positions });
		} catch {
			// Reporting must not mask the original exception.
		}
	}
	return { send, capture };
}
