import { frameAt, frameRateOf } from "@postpin-io/plugin-core/comp";
import type { FrameRate } from "@postpin-io/shared/types/TimelineSnapshot";
import { ae, isComp } from "./host";
import type { CompItem } from "./types";

export class AfterEffectsError extends Error {}

export interface Active {
	comp: CompItem;
	rate: FrameRate;
	/** absolute frame of the comp's start (its Start Timecode) */
	startFrame: number;
}

// The comp last seen active. With the focus in PostPin's panel After Effects may report no active
// item, the comp the user works in is still the one they had open.
let lastCompId: number | null = null;

export function activeComp(): Active {
	const project = ae.project;
	let comp = isComp(project.activeItem) ? project.activeItem : null;
	if (comp) lastCompId = comp.id;
	else if (lastCompId !== null) {
		const last = project.itemByID(lastCompId);
		comp = isComp(last) ? last : null;
	}
	if (!comp) throw new AfterEffectsError("Open a composition in After Effects first");
	const rate = frameRateOf(comp.frameRate, comp.dropFrame === true);
	return { comp, rate, startFrame: frameAt(comp.displayStartTime, rate) };
}

/**
 * After Effects projects have no id, so the project file stands for the project. A project saved
 * under a new name counts as a new project.
 */
export function projectId(): string {
	const file = ae.project.file;
	if (!file) throw new AfterEffectsError("Save the After Effects project first");
	return file;
}

/** The project file's name without folder and extension */
export const projectName = (file: string) =>
	file.replace(/^.*[\\/]/, "").replace(/\.(aep|aepx)$/i, "");
