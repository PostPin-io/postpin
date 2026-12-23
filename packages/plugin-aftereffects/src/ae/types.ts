// The parts of After Effects' UXP API (require("aftereffects")) PostPin uses. Adobe publishes no
// types for it, so these follow the reference at
// https://developer.adobe.com/after-effects/uxp/after-effects-api/ and what After Effects (Beta)
// 27.1 actually returns, which differs: queueInAME, applyTemplate and remove return nothing.
// The API mirrors ExtendScript: properties are plain values, indices count from 1.

/** The module: the application as `app`, with the enums and constructors next to it */
export interface ScriptingModule {
	app: AfterEffects;
	MarkerValue?: new (comment: string) => MarkerValue;
	RQItemStatus?: Record<RQItemStatusName, number>;
	PREFType?: Record<string, number>;
}

export type RQItemStatusName =
	| "WILL_CONTINUE"
	| "NEEDS_OUTPUT"
	| "UNQUEUED"
	| "QUEUED"
	| "RENDERING"
	| "USER_STOPPED"
	| "ERR_STOPPED"
	| "DONE";

export interface AfterEffects {
	project: Project;
	preferences: Preferences;
	version: string;
	beginUndoGroup(name: string): void;
	endUndoGroup(): void;
}

export interface Project {
	/** absolute path, empty or null while the project is unsaved */
	file: string | null;
	dirty: boolean;
	activeItem: Item | null;
	renderQueue: RenderQueue;
	itemByID(id: number): Item | null;
}

export interface Item {
	id: number;
	name: string;
	typeName: string;
}

export interface CompItem extends Item {
	dynamicLinkGUID: string;
	frameRate: number;
	/** seconds */
	duration: number;
	/** the Start Timecode, in seconds */
	displayStartTime: number;
	/** the current-time indicator, seconds from the comp's start; setting it moves it */
	time: number;
	/** the work area, seconds from the comp's start; left out by After Effects versions without it */
	workAreaStart?: number;
	workAreaDuration?: number;
	dropFrame: boolean;
	numLayers: number;
	/** the comp markers */
	markerProperty: Property;
	layer(index: number): Layer;
}

export interface FootageItem extends Item {
	/** the file, null for solids and placeholders */
	file: string | null;
	mainSource: { color?: number[]; isStill?: boolean } | null;
	frameRate: number;
	hasVideo: boolean;
	hasAudio: boolean;
}

export interface Layer {
	id: number;
	name: string;
	/** "ADBE AV Layer", "ADBE Text Layer", "ADBE Vector Layer", "ADBE Camera Layer", … */
	matchName: string;
	label: number;
	enabled: boolean;
	nullLayer: boolean;
	adjustmentLayer: boolean;
	inPoint: number;
	outPoint: number;
	startTime: number;
	stretch: number;
	// AVLayer only (also text and shape layers)
	audioEnabled?: boolean;
	guideLayer?: boolean;
	timeRemapEnabled?: boolean;
	source?: CompItem | FootageItem | null;
}

export interface Property {
	numKeys: number;
	keyTime(index: number): number;
	keyValue(index: number): MarkerValue;
	/** adds a marker at `time` and returns its index */
	addKey(time: number): number;
	setValueAtKey(index: number, value: MarkerValue): void;
	/** sets a marker at `time`, replacing one that is there */
	setValueAtTime(time: number, value: MarkerValue): void;
	removeKey(index: number): void;
}

export interface MarkerValue {
	comment: string;
	/** seconds */
	duration: number;
	/** 0 for None, 1–16 for the labels */
	label: number;
	cuePointName: string;
	eventCuePoint: boolean;
	getParameters(): Record<string, string>;
	setParameters(parameters: Record<string, string>): void;
}

export interface RenderQueue {
	rendering: boolean;
	numItems: number;
	canQueueInAME: boolean;
	items: { add(comp: CompItem): RenderQueueItem };
	item(index: number): RenderQueueItem;
	/** the last render error */
	lastError: string;
	/** starts rendering the queued items and returns right away */
	renderAsync(skipCheck?: boolean): void;
	queueInAME(startImmediately: boolean): void;
	stopRendering(): void;
}

export interface RenderQueueItem {
	/** one of RQItemStatus */
	status: number;
	/** queued to render when the queue starts */
	render: boolean;
	timeSpanStart: number;
	timeSpanDuration: number;
	elapsedSeconds: number;
	templates: string[];
	applyTemplate(name: string): void;
	outputModule(index: number): OutputModule;
	remove(): void;
}

export interface OutputModule {
	/** the output's path */
	file: string;
	templates: string[];
	applyTemplate(name: string): void;
	setSettings(settings: Record<string, unknown>): boolean;
}

export interface Preferences {
	getPrefAsString(section: string, key: string, prefType?: number): string;
}
