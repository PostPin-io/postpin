import type { Settings } from "@postpin-io/plugin-core/bridge";
import { createStore } from "./store";

const store = createStore<{ settings: Partial<Settings>; useMediaEncoder: boolean }>(
	"settings.json",
	{ settings: {}, useMediaEncoder: true },
);

export const settingsStore = {
	update: store.update,
	async read() {
		// createStore only merges top-level keys. Older Premiere panels saved a
		// nested settings object without a renderPreset, even after an upgrade.
		const { settings, useMediaEncoder } = await store.read();
		return {
			useMediaEncoder,
			settings: {
				...settings,
				renderToDisk: settings.renderToDisk ?? false,
				outputPath: settings.outputPath ?? "",
				filename: settings.filename ?? "",
				renderPreset: settings.renderPreset ?? "",
			} satisfies Settings,
		};
	},
};
