import { version } from "$app/env";
import { CLIENT_STACK_REPORTS, SENTRY_DSN } from "$app/env/private";
import type { Handle } from "@sveltejs/kit/hooks";
import { createSentry } from "@postpin-io/shared/logic/sentry";
import { clientReport, STACK_PATH } from "@postpin-io/shared/logic/stack-report";
import { safeParse } from "valibot";

const server = createSentry(SENTRY_DSN);
const clients = CLIENT_STACK_REPORTS && createSentry(SENTRY_DSN);
export const reportsEnabled = !!clients;

export function reportServerError(error: unknown) {
	server?.capture(error, "server", version);
}

// Runs before session lookup. Never forward cookies, client headers or the original body.
// Desktop and Resolve render their panels from file:// (Origin: null).
export const stackHandler: Handle = async ({ event, resolve }) => {
	if (event.url.pathname !== STACK_PATH) return resolve(event);
	if (!clients) return new Response(null, { status: 404 });
	const { request } = event;
	const origin = request.headers.get("origin");
	if (origin && origin !== "null" && origin !== event.url.origin)
		return new Response(null, { status: 403 });
	const headers = {
		"access-control-allow-origin": "*",
		"access-control-allow-methods": "POST",
		"access-control-allow-headers": "Content-Type",
		"cache-control": "no-store",
	};
	const reply = (status: number) => new Response(null, { status, headers });
	if (request.method === "OPTIONS") return reply(204);
	if (request.method !== "POST") return reply(405);
	if (request.headers.has("authorization") || request.headers.has("cookie")) return reply(400);
	if (request.headers.get("content-type") !== "application/json") return reply(415);
	const reader = request.body?.getReader();
	if (!reader) return reply(400);
	try {
		const decoder = new TextDecoder();
		let body = "";
		let size = 0;
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			size += value.byteLength;
			if (size > 2048) {
				void reader.cancel().catch(() => {});
				return reply(413);
			}
			body += decoder.decode(value, { stream: true });
		}
		const report = safeParse(clientReport, JSON.parse(body + decoder.decode()));
		if (!report.success) return reply(400);
		clients.send(report.output);
		return reply(204);
	} catch {
		return reply(400);
	}
};
