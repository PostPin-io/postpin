import * as v from "valibot";

export const STACK_PATH = "/api/stack-report";
export const STACK_HEADER = "X-PostPin-Stack-Reports";
const products = ["web", "desktop", "resolve", "premiere", "aftereffects"] as const;
export type Product = (typeof products)[number];
const kinds = [
	"Error",
	"TypeError",
	"ReferenceError",
	"RangeError",
	"SyntaxError",
	"URIError",
	"AggregateError",
] as const;
const coordinate = v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(99_999_999));
const asset =
	/^(?:ui|index|[A-Za-z0-9_-]{8}|[0-9]{1,4}\.[A-Za-z0-9_-]{8}|(?:app|start)\.[A-Za-z0-9_-]{8})\.js$/;
const maxFrames = 20;

// The public endpoint accepts only positions in built bundles. No arbitrary strings, even for
// function names (which can be user-controlled), messages, file paths or stack context.
export const clientReport = v.strictObject({
	product: v.picklist(products),
	release: v.pipe(v.string(), v.regex(/^\d{1,5}\.\d{1,5}\.\d{1,5}$/)),
	kind: v.picklist(kinds),
	frames: v.pipe(
		v.array(v.strictTuple([v.pipe(v.string(), v.regex(asset)), coordinate, coordinate])),
		v.minLength(1),
		v.maxLength(maxFrames),
	),
});
export type ClientReport = v.InferOutput<typeof clientReport>;
export type StackReport = Omit<ClientReport, "product"> & {
	product: Product | "server" | "worker";
};

// Match V8's "at fn (url:line:column)" and WebKit/Firefox's "fn@url:line:column".
// Only the part selected by bundle() can leave the process.
export function stackPositions(error: unknown, bundle: (url: string) => string | undefined) {
	if (!(error instanceof Error) || typeof error.stack !== "string") return;
	// A multi-line V8 error message can itself contain text that looks like stack frames.
	const stack = error.stack;
	const header = error.name + ": " + error.message;
	const trace = stack.startsWith(header + "\n") ? stack.slice(header.length + 1) : stack;
	const kind = kinds.find((k) => k === error.name) ?? "Error";
	const frames: StackReport["frames"] = [];
	for (const line of trace.slice(0, 32768).split("\n")) {
		const match = /^(?:\s*at (?:.*? \()?|[^@]*@)(.+):(\d{1,8}):(\d{1,8})\)?$/.exec(line);
		if (!match) continue;
		const file = bundle(match[1]!);
		if (!file) continue;
		frames.push([file, Number(match[2]), Number(match[3])]);
		if (frames.length === maxFrames) break;
	}
	if (frames.length) return { kind, frames };
}

function clientBundle(product: Product, origin: string, url: string) {
	if (product === "web") {
		if (!url.startsWith(origin + "/")) return;
		return /^\/_app\/immutable\/(?:chunks|nodes|entry)\/([\w.-]+\.js)$/.exec(
			url.slice(origin.length),
		)?.[1];
	}
	if (product === "desktop" || product === "resolve") {
		if (/^file:\/\/.*\/assets\/index-[\w-]{8}\.js$/.test(url)) return "index.js";
	} else if (/(?:^|\/)ui\.js$/.test(url)) return "ui.js";
}

export function clientReporter(
	product: Product,
	release: string,
	server: string,
	send: typeof fetch,
) {
	let next = 0;
	return (error: unknown) => {
		try {
			if (Date.now() < next) return;
			const positions = stackPositions(error, (url) => clientBundle(product, server, url));
			if (!positions) return;
			const result = v.safeParse(clientReport, { product, release, ...positions });
			if (!result.success) return;
			next = Date.now() + 10_000;
			// Never use the API client here: it adds the signed-in user's credentials.
			void send(server + STACK_PATH, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				credentials: "omit",
				referrerPolicy: "no-referrer",
				redirect: "error",
				body: JSON.stringify(result.output),
			}).catch(() => {});
		} catch {
			// A throwing stack getter or unavailable transport must never affect error handling.
		}
	};
}
