// Guards the list of supported editors: a program the plugins know but the web app doesn't
// stays missing from the landing page and the install tutorials without anyone noticing.
// Checklist for a new editor: docs/adding-an-editor.md
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { PLUGIN_PROGRAMS } from "#lib/plugin-programs.ts";

const packages = path.resolve(import.meta.dirname, "../../../..");
const read = (file: string) => readFileSync(path.join(packages, file), "utf8");

/** PostPin Desktop's adapters: `{ id: "reaper", name: "REAPER", platforms: ALL_PLATFORMS, … }` */
function desktopAdapters() {
	const source = read("desktop/src/adapters/index.ts");
	const all = /const ALL_PLATFORMS = (\[[^\]]*\])/.exec(source)?.[1];
	const list = source.slice(source.indexOf("const ALL_ADAPTERS"));
	return [
		...list.matchAll(/\{\s*id:\s*"([^"]+)",[^}]*?platforms:\s*(ALL_PLATFORMS|\[[^\]]*\])/g),
	].map((m) => ({
		id: m[1]!,
		platforms: JSON.parse(m[2] === "ALL_PLATFORMS" ? all! : m[2]!) as string[],
	}));
}

/** Just the ids, without relying on the platforms' syntax: `{ id: "reaper", … }` */
function desktopAdapterIds() {
	const source = read("desktop/src/adapters/index.ts");
	const list = source.slice(source.indexOf("const ALL_ADAPTERS"));
	return [...list.matchAll(/\{\s*id:\s*"([^"]+)"/g)].map((m) => m[1]);
}

/** Node's process.platform for the OSes of PLUGIN_PROGRAMS */
const PLATFORM = { mac: "darwin", windows: "win32", linux: "linux" } as const;

/** The hostNames plugin-core shows with a logo: `REAPER: { displayName: … }` */
function pluginCoreHosts() {
	const source = read("plugin-core/src/ui/hosts.ts");
	const map = source.slice(source.indexOf("const HOSTS"), source.indexOf("};"));
	return [...map.matchAll(/^\t(?:"([^"]+)"|(\w+)):\s*\{\s*displayName:[^}]*logo:\s*(\w+)/gm)]
		.filter((m) => m[3] !== "null")
		.map((m) => m[1] ?? m[2]);
}

describe("PLUGIN_PROGRAMS", () => {
	it("has every PostPin Desktop adapter", () => {
		const ids = desktopAdapterIds();
		expect(ids.length).toBeGreaterThan(0);
		const programs = PLUGIN_PROGRAMS.flatMap((p) =>
			p.install.guide === "install-desktop" ? [p.install.program] : [],
		);
		expect(programs.toSorted()).toEqual(ids.toSorted());
	});

	it("offers each PostPin Desktop program on the OSes its adapter runs on", () => {
		const adapters = desktopAdapters();
		// every adapter's platforms were found
		expect(adapters.map((a) => a.id)).toEqual(desktopAdapterIds());
		for (const p of PLUGIN_PROGRAMS) {
			if (p.install.guide !== "install-desktop") continue;
			const { program } = p.install;
			const adapter = adapters.find((a) => a.id === program);
			expect(p.os.map((os) => PLATFORM[os]).toSorted(), program).toEqual(
				adapter?.platforms.toSorted(),
			);
		}
	});

	it("keeps the plugins of their own off Linux, which only PostPin Desktop is built for", () => {
		for (const p of PLUGIN_PROGRAMS) {
			if (p.install.guide !== "install-desktop") expect(p.os, p.name).not.toContain("linux");
		}
	});

	it("has every host plugin-core has a logo for", () => {
		const hosts = pluginCoreHosts();
		expect(hosts.length).toBeGreaterThan(0);
		for (const host of hosts) {
			expect(
				PLUGIN_PROGRAMS.map((p) => p.hostName),
				host,
			).toContain(host);
		}
	});

	it("has a landing page icon for every program", () => {
		for (const { icon } of PLUGIN_PROGRAMS) {
			expect(existsSync(path.join(packages, "postpin/static/landing", `${icon}.png`)), icon).toBe(
				true,
			);
		}
	});

	it("has texts in the PostPin Desktop install tutorial for every program but Pro Tools", () => {
		// Pro Tools' texts are the fallback, so a program without its own would get those
		const tutorial = read(
			"postpin/src/lib/components/guides/tutorials/InstallDesktopTutorial.svelte",
		);
		for (const p of PLUGIN_PROGRAMS) {
			if (p.install.guide !== "install-desktop" || p.install.program === "pro-tools") continue;
			expect(tutorial, p.install.program).toMatch(new RegExp(`\\b${p.install.program}\\b`));
		}
	});
});
