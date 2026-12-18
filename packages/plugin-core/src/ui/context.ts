import { createContext } from "svelte";
import type { HostBridge, NleBridge } from "../bridge";

export interface Bridges {
	nle: NleBridge;
	host: HostBridge;
}

// Set by App, read by every component below it
export const [getBridges, setBridges] = createContext<Bridges>();

// Each UI entry supplies the identity of its own package, even before the host connects.
export interface PluginBuild {
	product: string;
	version: string;
}

export const [getBuild, setBuild] = createContext<PluginBuild>();
