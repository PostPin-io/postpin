// What tells the UXP plugins apart: set once by startPanel (panel.ts) before any bridge runs

export interface PluginConfig {
	/** The device-flow client, must be listed in DEVICE_CLIENTS on the server */
	clientId: string;
	/** The host as people call it: "Premiere Pro", "After Effects" */
	appName: string;
}

let current: PluginConfig | null = null;

export function setPluginConfig(config: PluginConfig) {
	current = config;
}

export function pluginConfig(): PluginConfig {
	if (!current) throw new Error("startPanel() sets the plugin config first");
	return current;
}
