import type { DesktopOs } from "./downloads.ts";

/**
 * The programs PostPin has a plugin for, as the web app talks about them. Keyed by the plugin's
 * `hostName` (what it stores in a marker set), with its device-flow client (DEVICE_CLIENTS).
 * The display names match the plugins' own (plugin-core/src/ui/hosts.ts).
 *
 * The single list of supported editors in the web app: the landing page and the plugin question
 * are built from it. A new editor starts here, see docs/adding-an-editor.md.
 */
export interface PluginProgram {
	hostName: string;
	/** As shown on screen: "DaVinci Resolve" */
	name: string;
	clientId: string;
	/** What the plugin is called there: in Pro Tools it is PostPin Desktop */
	plugin: string;
	/** A marker in that program: memory locations in Pro Tools */
	marker: { one: string; many: string };
	/** The plugin can also render to disk (capabilities.renderToDisk) */
	renderToDisk: boolean;
	/** The full product name on the landing page: "Avid Pro Tools" */
	productName: string;
	/** Its app icon, static/landing/<icon>.png (a copy of plugin-core/src/ui/logos/) */
	icon: string;
	/** Its page on docs.postpin.io */
	docs: string;
	/**
	 * Where the plugin runs, which is where the program runs too: the install tutorial offers
	 * these. A PostPin Desktop program matches its adapter's `platforms`
	 */
	os: readonly DesktopOs[];
	/**
	 * The install tutorial the plugin question starts. PostPin Desktop's serves several programs:
	 * `program` is its adapter id (packages/desktop/src/adapters/index.ts) and picks the variant.
	 */
	install:
		| { guide: "install-resolve" | "install-premiere" | "install-aftereffects" }
		| { guide: "install-desktop"; program: string };
}

const MAC_WINDOWS = ["mac", "windows"] as const;
const ALL_OS = ["mac", "windows", "linux"] as const;

export const PLUGIN_PROGRAMS: readonly PluginProgram[] = [
	{
		hostName: "Resolve",
		name: "DaVinci Resolve",
		clientId: "io.postpin.plugin.resolve",
		plugin: "the PostPin plugin",
		marker: { one: "marker", many: "markers" },
		renderToDisk: true,
		productName: "DaVinci Resolve Studio",
		icon: "davinci-resolve",
		docs: "/plugins/resolve",
		os: MAC_WINDOWS,
		install: { guide: "install-resolve" },
	},
	{
		hostName: "Premiere Pro",
		name: "Premiere Pro",
		clientId: "io.postpin.plugin.premiere",
		plugin: "the PostPin plugin",
		marker: { one: "marker", many: "markers" },
		renderToDisk: false,
		productName: "Adobe Premiere Pro",
		icon: "premiere-pro",
		docs: "/plugins/premiere",
		os: MAC_WINDOWS,
		install: { guide: "install-premiere" },
	},
	{
		hostName: "After Effects",
		name: "After Effects",
		clientId: "io.postpin.plugin.aftereffects",
		plugin: "the PostPin plugin",
		/** composition markers */
		marker: { one: "marker", many: "markers" },
		renderToDisk: true,
		productName: "Adobe After Effects",
		icon: "after-effects",
		docs: "/plugins/aftereffects",
		os: MAC_WINDOWS,
		install: { guide: "install-aftereffects" },
	},
	{
		hostName: "Pro Tools",
		name: "Pro Tools",
		clientId: "io.postpin.desktop",
		plugin: "PostPin Desktop",
		marker: { one: "memory location", many: "memory locations" },
		renderToDisk: false,
		productName: "Avid Pro Tools",
		icon: "pro-tools",
		docs: "/plugins/protools",
		os: MAC_WINDOWS,
		install: { guide: "install-desktop", program: "pro-tools" },
	},
	{
		hostName: "REAPER",
		name: "REAPER",
		clientId: "io.postpin.desktop",
		plugin: "PostPin Desktop",
		/** ranges become regions, but REAPER calls both markers in its marker list */
		marker: { one: "marker", many: "markers" },
		renderToDisk: false,
		productName: "REAPER",
		icon: "reaper",
		docs: "/plugins/reaper",
		os: ALL_OS,
		install: { guide: "install-desktop", program: "reaper" },
	},
	{
		hostName: "Baselight",
		name: "Baselight",
		clientId: "io.postpin.desktop",
		plugin: "PostPin Desktop",
		/** timeline marks */
		marker: { one: "mark", many: "marks" },
		renderToDisk: false,
		productName: "FilmLight Baselight",
		icon: "baselight",
		docs: "/plugins/baselight",
		os: ["mac", "linux"],
		install: { guide: "install-desktop", program: "baselight" },
	},
	{
		hostName: "FilmCraft",
		name: "FilmCraft",
		clientId: "io.postpin.desktop",
		plugin: "PostPin Desktop",
		marker: { one: "marker", many: "markers" },
		renderToDisk: false,
		productName: "FilmCraft",
		icon: "filmcraft",
		docs: "/plugins/filmcraft",
		os: ALL_OS,
		install: { guide: "install-desktop", program: "filmcraft" },
	},
	{
		hostName: "EffectCraft",
		name: "EffectCraft",
		clientId: "io.postpin.desktop",
		plugin: "PostPin Desktop",
		/** composition markers */
		marker: { one: "marker", many: "markers" },
		renderToDisk: true,
		productName: "EffectCraft",
		icon: "effectcraft",
		docs: "/plugins/effectcraft",
		os: MAC_WINDOWS,
		install: { guide: "install-desktop", program: "effectcraft" },
	},
	{
		hostName: "SoundCraft",
		name: "SoundCraft",
		clientId: "io.postpin.desktop",
		plugin: "PostPin Desktop",
		/** memory locations: markers, and selections for ranges */
		marker: { one: "marker", many: "markers" },
		renderToDisk: false,
		productName: "SoundCraft",
		icon: "soundcraft",
		docs: "/plugins/soundcraft",
		os: MAC_WINDOWS,
		install: { guide: "install-desktop", program: "soundcraft" },
	},
];

export const programByHost = (hostName: string | null | undefined) =>
	PLUGIN_PROGRAMS.find((p) => p.hostName === hostName) ?? null;

/**
 * null also for a client that serves several programs: PostPin Desktop works with Pro Tools,
 * REAPER, Baselight, FilmCraft, EffectCraft and SoundCraft
 */
export function programByClient(clientId: string | null | undefined) {
	const matches = PLUGIN_PROGRAMS.filter((p) => p.clientId === clientId);
	return matches.length === 1 ? matches[0] : null;
}
