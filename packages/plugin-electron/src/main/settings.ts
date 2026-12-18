import type { Settings } from "@postpin-io/plugin-core/bridge";
import Store from "electron-store";

export function createSettings() {
	const store = new Store<{ lastSettings?: Partial<Settings> }>();

	return {
		get(): Settings {
			const settings = store.get("lastSettings") ?? {};
			return {
				...(settings.disableStackReports !== undefined && {
					disableStackReports: settings.disableStackReports,
				}),
				filename: settings.filename ?? "",
				outputPath: settings.outputPath ?? "",
				renderToDisk: settings.renderToDisk ?? false,
				renderPreset: settings.renderPreset ?? "",
				...(settings.targets !== undefined && { targets: settings.targets }),
				...(settings.useInOut !== undefined && { useInOut: settings.useInOut }),
			};
		},
		save(settings: Settings) {
			store.set("lastSettings", settings);
		},
	};
}
