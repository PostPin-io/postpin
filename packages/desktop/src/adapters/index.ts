import type { NleBridge } from "@postpin-io/plugin-core/bridge";
import { createBaselightAdapter } from "./baselight";
import { createEffectCraftAdapter } from "./effectcraft";
import { createFilmCraftAdapter } from "./filmcraft";
import { createProToolsAdapter } from "./pro-tools";
import { createReaperAdapter } from "./reaper";
import { createSoundCraftAdapter } from "./soundcraft";

export interface HostAdapter {
	id: string;
	// shown in the host picker, and its hostName (for the logo)
	name: string;
	/** Where the program runs. Elsewhere PostPin Desktop doesn't offer it. Keep in step with `os`
	 * in PLUGIN_PROGRAMS (packages/postpin/src/lib/plugin-programs.ts), a test compares them */
	platforms: readonly NodeJS.Platform[];
	create(): NleBridge;
}

const ALL_PLATFORMS = ["darwin", "win32", "linux"] as const;

const ALL_ADAPTERS: HostAdapter[] = [
	{
		id: "pro-tools",
		name: "Pro Tools",
		platforms: ["darwin", "win32"],
		create: createProToolsAdapter,
	},
	{ id: "reaper", name: "REAPER", platforms: ALL_PLATFORMS, create: createReaperAdapter },
	// FilmLight has no Windows version
	{
		id: "baselight",
		name: "Baselight",
		platforms: ["darwin", "linux"],
		create: createBaselightAdapter,
	},
	// FilmCraft has a Linux build (a snap), the other ArtCraft apps don't yet
	{ id: "filmcraft", name: "FilmCraft", platforms: ALL_PLATFORMS, create: createFilmCraftAdapter },
	{
		id: "effectcraft",
		name: "EffectCraft",
		platforms: ["darwin", "win32"],
		create: createEffectCraftAdapter,
	},
	{
		id: "soundcraft",
		name: "SoundCraft",
		platforms: ["darwin", "win32"],
		create: createSoundCraftAdapter,
	},
];

/** The programs on this computer's OS, in the order of the host picker */
export const ADAPTERS = ALL_ADAPTERS.filter((a) => a.platforms.includes(process.platform));

// One bridge per host, created on first selection. Adapters keep connection state
// (e.g. the PTSL registration), so switching back reuses it.
const created = new Map<string, NleBridge>();
let selectedId: string | null = null;
// Calls that change the NLE or take long. Switching hosts meanwhile would send the rest of the
// work to the other host, reads are fine because the UI reloads after a switch.
let busyCalls = 0;

export function getSelectedHost(): string | null {
	return selectedId;
}

export function selectHost(id: string) {
	const adapter = ADAPTERS.find((a) => a.id === id);
	if (!adapter) throw new Error(`Unknown host ${id}`);
	if (busyCalls > 0 && id !== selectedId) {
		throw new Error("Wait for the current action to finish before switching programs");
	}
	if (!created.has(id)) created.set(id, adapter.create());
	selectedId = id;
}

function current(): NleBridge {
	const bridge = selectedId ? created.get(selectedId) : undefined;
	if (!bridge) throw new Error("No program selected");
	return bridge;
}

async function busy<T>(call: () => Promise<T>): Promise<T> {
	busyCalls++;
	try {
		return await call();
	} finally {
		busyCalls--;
	}
}

// Forwards every call to the selected host, so the window keeps one bridge across switches
export function createSwitchBridge(): NleBridge {
	return {
		getCapabilities: async () => current().getCapabilities(),
		getProjectId: async () => current().getProjectId(),
		getTimelineInfo: async () => current().getTimelineInfo(),
		getMarkers: async () => current().getMarkers(),
		setMarkers: (markers) => busy(() => current().setMarkers(markers)),
		removeMarkers: (nleIds) => busy(() => current().removeMarkers(nleIds)),
		clearMarkers: () => busy(() => current().clearMarkers()),
		ensureCategories: (categories) =>
			busy(async () => {
				const bridge = current();
				if (!bridge.ensureCategories) throw new Error("This program can't add categories");
				return bridge.ensureCategories(categories);
			}),
		seekTo: async (frame) => {
			const bridge = current();
			if (!bridge.seekTo) throw new Error("This program can't move its playhead");
			await bridge.seekTo(frame);
		},
		getPlayhead: async () => {
			const bridge = current();
			if (!bridge.getPlayhead) throw new Error("This program can't tell where its playhead is");
			return bridge.getPlayhead();
		},
		getRenderRange: async () => {
			const bridge = current();
			if (!bridge.getRenderRange)
				throw new Error("This program can't render a part of the timeline");
			return bridge.getRenderRange();
		},
		getRenderPresets: async () => current().getRenderPresets(),
		renderPreview: (onProgress, range) =>
			busy(() =>
				range ? current().renderPreview(onProgress, range) : current().renderPreview(onProgress),
			),
		renderToDisk: (options, onProgress) => busy(() => current().renderToDisk(options, onProgress)),
		buildTimelineSnapshot: async () => current().buildTimelineSnapshot(),
	};
}
