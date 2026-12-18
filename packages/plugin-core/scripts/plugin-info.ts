import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

type Notice = { name: string; version?: string; identifier?: string; text?: string };
const root = fileURLToPath(new URL("../../../", import.meta.url));
const read = (path: string) => readFileSync(path, "utf8").trim();
const escape = (text: string) =>
	text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

const license = (name: string) =>
	read(join(root, "packages/plugin-core/scripts/licenses", name + ".txt"));

// These npm packages omit their license files. Keep the upstream notices offline too.
// protobuf-es v2.17.0 LICENSE + dist/esm/wire/varint.js, woltapp/blurhash License.md,
// nodable/val-parsers LICENSE, and the MIT license and author declared by lazy-val.
const missing: Record<string, string> = {
	"@bufbuild/protobuf": "protobuf",
	blurhash: "blurhash",
	"@nodable/entities": "entities",
	"lazy-val": "lazy-val",
};

// The Electron main process and preload are bundled separately from the Vite UI.
// Read license and notice files from the exact package versions esbuild included.
function packageNotices(inputs: string[]): Notice[] {
	const dirs = new Set<string>();
	for (const input of inputs) {
		const dir = resolve(input)
			.replaceAll("\\", "/")
			.match(/^.*\/node_modules\/(?:@[^/]+\/)?[^/]+/);
		if (dir) dirs.add(dir[0]);
	}
	return [...dirs].map((dir) => {
		const read = (file: string) => readFileSync(join(dir, file), "utf8").trim();
		const { name, version, license } = JSON.parse(read("package.json"));
		const files = readdirSync(dir, { withFileTypes: true }).filter(
			(file) => file.isFile() && /^(licen[cs]e|copying|notice)\b/i.test(file.name),
		);
		return {
			name,
			version,
			identifier: license,
			text: files.map((file) => read(file.name)).join("\n\n"),
		};
	});
}

export function writeElectronNotices(outputs: { inputs: Record<string, unknown> }[]) {
	const inputs = outputs.flatMap((output) => Object.keys(output.inputs));
	writeFileSync("dist/licenses.json", JSON.stringify(packageNotices(inputs)));
}

// Keep the license texts outside the startup bundle. A local document also works in
// file:// panels where fetch is restricted. No scripts or external resources.
function page(notices: Notice[]) {
	const byPackage = new Map<string, string>();
	for (const { name, version, identifier, text } of notices) {
		const title = [name, version, identifier].filter(Boolean).join(" · ");
		const fallback = missing[name];
		byPackage.set(
			title,
			text || (fallback ? license(fallback) : "License text unavailable in this package."),
		);
	}
	const entries = [...byPackage]
		.sort(([a], [b]) => a.localeCompare(b))
		.map(
			([title, text]) =>
				`<details><summary>${escape(title)}</summary><pre>${escape(text)}</pre></details>`,
		);
	return `<!doctype html><html lang="en"><meta charset="utf-8"><title>Open source licenses</title>
	<style>html{color-scheme:light dark;background:Canvas;color:CanvasText} body{font:13px/1.5 system-ui;margin:0;padding:0 10px}
	summary{cursor:pointer;padding:6px 0;font-weight:500} details{border-bottom:1px solid #8884;overflow-wrap:anywhere}
	pre{white-space:pre-wrap;font:inherit}</style><body>${entries.join("\n")}</body></html>`;
}

export function pluginLicenses(dir: string): Plugin {
	const { name, version } = JSON.parse(read(join(dir, "package.json")));
	const desktop = name === "@postpin-io/desktop";
	const extras: Notice[] = [
		{ name: "PostPin", version, identifier: "MIT", text: read(join(root, "LICENSE")) },
		...packageNotices(
			["tailwindcss", "daisyui", ...(desktop ? ["electron"] : [])].map((name) =>
				join(dir, "node_modules", name),
			),
		),
	];
	if (name !== "@postpin-io/aftereffects-plugin") {
		// FFmpeg n9.1 COPYING.GPLv2 and COPYING.GPLv3 (Linux).
		extras.push(
			{ name: "FFmpeg and ffprobe", text: read(join(root, "tools/ffmpeg/LICENSE.md")) },
			{ name: "GNU GPL v2", text: license("GPL-2.0") },
		);
		if (desktop) extras.push({ name: "GNU GPL v3", text: license("GPL-3.0") });
	}
	return {
		name: "postpin-licenses",
		config: () => ({
			build: { license: { fileName: "licenses.json" } },
		}),
		configureServer(server) {
			server.middlewares.use("/licenses.html", (_req, res) => {
				res.setHeader("Content-Type", "text/html; charset=utf-8");
				// Vite prebundles the UI dependencies in development. Release builds use the actual bundle below.
				const deps = ["svelte", "@lucide/svelte", "delta-e"].map((pkg) =>
					join(root, "packages/plugin-core/node_modules", pkg),
				);
				res.end(page([...extras, ...packageNotices(deps)]));
			});
		},
		// Both Vite (Adobe panels) and esbuild (Electron) write the host notices before the UI build.
		generateBundle: {
			order: "post",
			handler(_, bundle) {
				const asset = bundle["licenses.json"];
				if (asset?.type !== "asset") throw new Error("Missing UI licenses");
				const host = resolve(dir, "dist/licenses.json");
				const notices = [
					...extras,
					...JSON.parse(String(asset.source)),
					...(existsSync(host) ? JSON.parse(read(host)) : []),
				];
				this.emitFile({ type: "asset", fileName: "licenses.html", source: page(notices) });
				delete bundle["licenses.json"];
			},
		},
	};
}
