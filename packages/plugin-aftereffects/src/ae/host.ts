import type { AfterEffects, CompItem, Item, ScriptingModule } from "./types";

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
export const scripting = load();
export const ae: AfterEffects = scripting.app;

/** new MarkerValue(comment) where After Effects has the constructor, see markers.ts */
export const createMarkerValue = scripting.MarkerValue
	? (comment: string) => new scripting.MarkerValue!(comment)
	: undefined;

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
