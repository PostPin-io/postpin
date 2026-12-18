import { describe, it, expect, vi, afterEach } from "vitest";
import { clientReporter, STACK_PATH } from "../../src/logic/stack-report.ts";
import { createSentry } from "../../src/logic/sentry.ts";

const origin = "https://postpin.example";
const dsn = "https://publickey@ingest.example/prefix/42";
function failure(stack: string) {
	const error = new TypeError("private message");
	error.stack = "TypeError: /Users/Private/Film.mov\n" + stack;
	return error;
}

afterEach(() => vi.unstubAllGlobals());

describe("client stack reports", () => {
	it.each([
		["resolve", "    at fn (file:///Users/Private/App/assets/index-ZXkalwYm.js:21:38)", "index.js"],
		["desktop", "    at file:///C:/Users/Private/App/assets/index-CixiqPM5.js:21:38", "index.js"],
		["aftereffects", "fn@plugin:/private/ui/ui.js:21:38", "ui.js"],
		["premiere", "    at fn (plugin:/private/ui/ui.js:21:38)", "ui.js"],
		[
			"web",
			"fn@https://postpin.example/_app/immutable/nodes/12.BHp6zzGo.js:21:38",
			"12.BHp6zzGo.js",
		],
		[
			"web",
			"    at private (https://postpin.example/_app/immutable/chunks/ABCD1234.js:21:38)",
			"ABCD1234.js",
		],
	] as const)("sends only %s code positions and fixed metadata", (product, stack, file) => {
		const send = vi.fn<typeof fetch>().mockResolvedValue(new Response());
		const report = clientReporter(product, "1.2.3", origin, send);
		report(failure(stack + "\n    at https://postpin.example/s/verysecret?share=secret:23:4"));
		expect(send).toHaveBeenCalledExactlyOnceWith(origin + STACK_PATH, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			credentials: "omit",
			referrerPolicy: "no-referrer",
			redirect: "error",
			body: JSON.stringify({
				product,
				release: "1.2.3",
				kind: "TypeError",
				frames: [[file, 21, 38]],
			}),
		});
	});

	it("drops anonymous, external and non-bundle frames, including a URL with a query", () => {
		const send = vi.fn<typeof fetch>();
		const report = clientReporter("web", "1.2.3", origin, send);
		for (const value of [
			"https://other.example/_app/immutable/chunks/AAAAAAAA.js",
			"https://postpin.example/s/secret",
			"https://postpin.example/_app/immutable/chunks/AAAAAAAA.js?share=secret",
			"file:///Users/Private/clip.js",
			"<anonymous>",
		]) {
			report(failure("    at " + value + ":1:20"));
		}
		report("not an error");
		report(
			Object.defineProperty(new Error(), "stack", {
				get() {
					throw new Error();
				},
			}),
		);
		expect(send).not.toHaveBeenCalled();
	});

	it("limits frames and repeated reports and tolerates a failed request", () => {
		const send = vi.fn<typeof fetch>().mockRejectedValue(new Error("offline"));
		const report = clientReporter("premiere", "1.2.3", origin, send);
		const error = failure("    at fn (plugin:/ui.js:123:45)\n".repeat(90));
		error.name = "PRIVATE";
		report(error);
		report(error);
		expect(send).toHaveBeenCalledTimes(1);
		const data = JSON.parse(String(send.mock.calls[0]![1]!.body));
		expect(data.frames).toHaveLength(20);
		expect(data.kind).toBe("Error");
	});
});

describe("Sentry transport", () => {
	it("has no default destination", () => {
		expect(createSentry(undefined)).toBeUndefined();
		expect(() => createSentry("http://key@host.example/1")).toThrow();
	});
	it("constructs an envelope from scratch with the caller first", () => {
		const send = vi.fn<typeof fetch>().mockResolvedValue(new Response());
		vi.stubGlobal("fetch", send);
		createSentry(dsn)!.capture(
			failure(
				[
					"    at Private (file:///app/build/server/chunks/auth.js:2:45)",
					"    at read (/Users/Private/node_modules/package/server/chunks/leak.js:8:22)",
					"    at /app/build/server/chunks/api.js:18:36",
				].join("\n"),
			),
			"server",
			"1.2.3",
		);
		const [url, options] = send.mock.calls[0]!;
		expect(url).toBe(
			"https://ingest.example/prefix/api/42/envelope/?sentry_version=7&sentry_key=publickey",
		);
		expect(options?.headers).toEqual({ "Content-Type": "application/x-sentry-envelope" });
		const raw = String(options?.body);
		expect(raw).not.toMatch(
			/Private|leak|Users|file:|private|message|cookie|request|user|breadcrumbs/i,
		);
		const [header, item, event] = raw
			.trim()
			.split("\n")
			.map((line) => JSON.parse(line));
		expect(header.event_id).toMatch(/^[a-f0-9]{32}$/);
		expect(item).toEqual({ type: "event" });
		expect(event.event_id).toBe(header.event_id);
		expect(event.exception.values[0].stacktrace.frames).toEqual([
			{ filename: "api.js", lineno: 18, colno: 36, in_app: true },
			{ filename: "auth.js", lineno: 2, colno: 45, in_app: true },
		]);
	});
	it("caps deliveries and ignores unrelated files", () => {
		const send = vi.fn<typeof fetch>().mockResolvedValue(new Response());
		vi.stubGlobal("fetch", send);
		const sink = createSentry(dsn)!;
		sink.capture(failure("    at /Users/Private/movie.js:12:34"), "worker", "1.2.3");
		expect(send).not.toHaveBeenCalled();
		for (let i = 0; i < 80; i++)
			sink.capture(failure("    at /app/packages/worker/src/index.ts:12:34"), "worker", "1.2.3");
		expect(send).toHaveBeenCalledTimes(60);
	});
});
