import { describe, expect, it, vi, afterEach } from "vitest";

const env = vi.hoisted(() => ({
	SENTRY_DSN: "https://key@ingest.example/42",
	CLIENT_STACK_REPORTS: true,
}));
vi.mock("$app/env/private", () => env);
vi.mock("$app/env", () => ({ version: "1.0.0" }));

const valid = {
	product: "resolve",
	kind: "Error",
	release: "1.0.0",
	frames: [["index.js", 1, 234]],
};
const url = new URL("https://postpin.example/api/stack-report");
const send = vi.fn<typeof fetch>();

async function run(payload: unknown, headers: Record<string, string> = {}) {
	const { stackHandler } = await import("#lib/server/stack-reports.ts");
	vi.stubGlobal("fetch", send.mockResolvedValue(new Response()));
	const request = new Request(url, {
		method: "POST",
		body: JSON.stringify(payload),
		headers: { "content-type": "application/json", ...headers },
	});
	return stackHandler({ event: { url, request }, resolve: vi.fn() } as never);
}

afterEach(() => {
	vi.unstubAllGlobals();
	send.mockClear();
	vi.resetModules();
	env.CLIENT_STACK_REPORTS = true;
});

describe("public stack receiver", () => {
	it("is off with a server-only DSN", async () => {
		env.CLIENT_STACK_REPORTS = false;
		expect((await run(valid)).status).toBe(404);
		expect(send).not.toHaveBeenCalled();
	});
	it("accepts a panel's opaque origin and discards transport metadata", async () => {
		const res = await run(valid, {
			origin: "null",
			"user-agent": "Private",
			"x-forwarded-for": "192.0.2.1",
		});
		expect(res.status).toBe(204);
		expect(res.headers.get("access-control-allow-origin")).toBe("*");
		expect(send).toHaveBeenCalledTimes(1);
		expect(JSON.stringify(send.mock.calls)).not.toMatch(/Private|192\.0\.2\.1/);
	});
	it("rejects extra fields, raw paths, credentials, other origins and oversized requests", async () => {
		for (const bad of [
			{ message: "private" },
			{ product: "server" },
			{ release: "private" },
			{ frames: [["/Users/private/ui.js", 1, 2]] },
			{ frames: [["ui.js", 1, 2, "secret"]] },
			{ frames: [] },
			{ frames: [["ui.js", -1, 3]] },
		]) {
			expect((await run({ ...valid, ...bad })).status).toBe(400);
		}
		expect((await run(valid, { authorization: "Bearer abc" })).status).toBe(400);
		expect((await run(valid, { cookie: "session=abc" })).status).toBe(400);
		expect((await run(valid, { origin: "https://example.net" })).status).toBe(403);
		expect((await run("x".repeat(2049))).status).toBe(413);
		expect(send).not.toHaveBeenCalled();
	});
});
