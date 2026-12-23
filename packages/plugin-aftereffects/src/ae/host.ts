import type { AfterEffects, CompItem, Item, MarkerValue, ScriptingModule } from "./types";

declare const require: (id: string) => any;

/** The scripting module, if it has the application as `app` (or is it, as the docs say) */
function asModule(module: any): ScriptingModule | null {
	if (!module) return null;
	if (module.app?.project) return module;
	if (module.project) return { app: module };
	return null;
}

/**
 * The scripting module: require("aftereffects") as documented for UXP plugins. Its application is
 * `app`, next to the enums (RQItemStatus, PREFType) and constructors (MarkerValue). Adobe's own
 * panels, like Frame.io in After Effects 27.0, reach the same module as
 * require("uxp").dvaaescripting, which stands in where require("aftereffects") is missing.
 */
function load(): ScriptingModule {
	const candidates = [() => require("aftereffects"), () => require("uxp").dvaaescripting];
	for (const candidate of candidates) {
		try {
			const module = asModule(candidate());
			if (module) return module;
		} catch {
			// not in this After Effects
		}
	}
	throw new Error("This After Effects has no scripting for UXP plugins (needs 27.1 or newer)");
}

// UXP provides the modules at runtime, vite.config.ts keeps them external
// The same package runs in Media Encoder, where the AE module isn't available.
export let scripting: ScriptingModule;
export let ae: AfterEffects;
export let createMarkerValue: ((comment: string) => MarkerValue) | undefined;

export function initAfterEffects() {
	scripting = load();
	ae = scripting.app;
	const Marker = scripting.MarkerValue;
	if (Marker) createMarkerValue = (comment) => new Marker(comment);
}

/** typeName is in After Effects' UI language, so a comp is told apart by what it has */
export const isComp = (item: Item | null | undefined): item is CompItem =>
	!!item && typeof (item as CompItem).numLayers === "number" && "markerProperty" in item;

/** Runs `change` as one undo step */
export function undoGroup<T>(name: string, change: () => T): T {
	ae.beginUndoGroup(name);
	try {
		return change();
	} finally {
		ae.endUndoGroup();
	}
}
