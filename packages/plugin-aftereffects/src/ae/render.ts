// Rendering through After Effects' Render Queue, or Media Encoder for the preview (the panel menu's
// "Render with Media Encoder", as in Premiere). PostPin adds an item of its own and removes it
// again; the user's queued items stay in the queue but don't render along: their Render checkboxes
// are off meanwhile and come back afterwards.
import type { DiskRenderOptions, RenderProgress } from "@postpin-io/plugin-core/bridge";
import { fs, sep } from "@postpin-io/plugin-uxp/host";
import { outputFolder } from "@postpin-io/plugin-uxp/output";
import { settingsStore } from "@postpin-io/plugin-uxp/settings";
import { AfterEffectsError } from "./comp";
import { ae, scripting, undoGroup } from "./host";
import { isCompleteMp4 } from "./mp4";
import type { CompItem, OutputModule, RenderQueueItem, RQItemStatusName } from "./types";

/** After Effects' own H.264 output module, rendered without Media Encoder */
const PREVIEW_TEMPLATE = "H.264 - Match Render Settings - 15 Mbps";

/** Output module templates people can pick; After Effects hides the "_HIDDEN" ones itself */
export const visibleTemplates = (templates: string[]) =>
	templates.filter((name) => !name.startsWith("_HIDDEN"));

export function previewTemplate(templates: string[]): string {
	const template =
		templates.find((name) => name === PREVIEW_TEMPLATE) ??
		visibleTemplates(templates).find((name) => /^H\.264\b/i.test(name));
	if (!template) {
		throw new AfterEffectsError("After Effects has no H.264 output module template");
	}
	return template;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface Job {
	item: RenderQueueItem;
	output: OutputModule;
	/** the user's items whose Render checkbox PostPin turned off */
	paused: RenderQueueItem[];
}

let rendering = false;

/** Adds the comp to the Render Queue, whole and with Best Settings, as the only item to render */
function addJob(comp: CompItem, configure: (output: OutputModule) => void): Job {
	const queue = ae.project.renderQueue;
	if (queue.rendering) {
		throw new AfterEffectsError(
			"After Effects is rendering. Wait until it's done, then try again.",
		);
	}
	const others: RenderQueueItem[] = [];
	for (let i = 1; i <= queue.numItems; i++) {
		const other = queue.item(i);
		if (other.render) others.push(other);
	}
	return undoGroup("PostPin: Render", () => {
		const item = queue.items.add(comp);
		const job: Job = { item, output: item.outputModule(1), paused: [] };
		try {
			try {
				item.applyTemplate("Best Settings");
			} catch {
				// the user's default render settings then
			}
			// the upload stands for the whole comp, not its work area
			item.timeSpanStart = 0;
			item.timeSpanDuration = comp.duration;
			configure(job.output);
			for (const other of others) {
				other.render = false;
				job.paused.push(other);
			}
			item.render = true;
			return job;
		} catch (err) {
			cleanUp(job);
			throw err;
		}
	});
}

function resume(job: Job) {
	for (const other of job.paused.splice(0)) {
		try {
			other.render = true;
		} catch {
			// removed from the queue meanwhile
		}
	}
}

function cleanUp(job: Job) {
	resume(job);
	try {
		job.item.remove();
	} catch {
		// the user removed it already
	}
}

function setOutputPath(output: OutputModule, path: string) {
	try {
		output.file = path;
		if (output.file === path) return;
	} catch {
		// try the settings instead
	}
	output.setSettings({ "Output File Info": { "Full Flat Path": path } });
}

async function fileSize(path: string): Promise<number | null> {
	try {
		return (await fs.lstat(path)).size as number;
	} catch {
		return null;
	}
}

async function readAt(path: string, offset: number, length: number): Promise<Uint8Array> {
	const fd = await fs.open(path, "r");
	try {
		const buffer = new ArrayBuffer(length);
		const { bytesRead } = await fs.read(fd, buffer, 0, length, offset);
		return new Uint8Array(buffer, 0, bytesRead);
	} finally {
		await fs.close(fd);
	}
}

// RQItemStatus as After Effects (Beta) 27.1 has it, where the module doesn't bring the enum
const STATUS_FALLBACK: Record<RQItemStatusName, number> = {
	WILL_CONTINUE: 3012,
	NEEDS_OUTPUT: 3013,
	UNQUEUED: 3014,
	QUEUED: 3015,
	RENDERING: 3016,
	USER_STOPPED: 3017,
	ERR_STOPPED: 3018,
	DONE: 3019,
};
const status = (name: RQItemStatusName) => (scripting.RQItemStatus ?? STATUS_FALLBACK)[name];

/** How long the queue may take to pick the item up */
const START_MS = 30_000;

/**
 * Renders the queue in After Effects and waits for PostPin's item. renderAsync, not render: the
 * blocking render() fails in a UXP panel ("Cannot read properties of undefined (reading 'sleep')",
 * it waits with ExtendScript's $.sleep), and After Effects stays usable meanwhile.
 */
async function renderInAfterEffects(job: Job): Promise<string> {
	const queue = ae.project.renderQueue;
	try {
		queue.renderAsync(true);
	} catch (err) {
		const reason = err instanceof Error ? err.message : String(err);
		throw new AfterEffectsError(`After Effects couldn't render: ${queue.lastError || reason}`);
	}
	const start = Date.now();
	for (;;) {
		await sleep(500);
		const current = job.item.status;
		if (current === status("DONE")) break;
		if (current === status("ERR_STOPPED")) {
			throw new AfterEffectsError(
				`After Effects couldn't render: ${queue.lastError || "it stopped"}`,
			);
		}
		if (current === status("USER_STOPPED")) {
			throw new AfterEffectsError("The render was stopped in After Effects");
		}
		if (current === status("QUEUED") && !queue.rendering && Date.now() - start > START_MS) {
			throw new AfterEffectsError("After Effects didn't start rendering");
		}
	}
	const path = job.output.file;
	if (!path || (await fileSize(path)) === null) {
		throw new AfterEffectsError(
			`After Effects didn't write the file${queue.lastError ? `: ${queue.lastError}` : ""}`,
		);
	}
	return path;
}

/** How long Media Encoder may take to start writing, and to stall while it writes */
const AME_START_MS = 90_000;
const AME_STALL_MS = 10 * 60_000;

/** Hands the item to Media Encoder and waits until the file is written to its end */
async function renderInMediaEncoder(job: Job, path: string) {
	const queue = ae.project.renderQueue;
	const state = () =>
		`item status ${job.item.status}, canQueueInAME ${queue.canQueueInAME}, ` +
		`rendering ${queue.rendering}, items ${queue.numItems}, lastError "${queue.lastError}"`;
	console.log(`[PostPin] queueing in Media Encoder: ${state()}`);
	try {
		queue.queueInAME(true);
		console.log(`[PostPin] queued in Media Encoder: ${state()}`);
	} catch (err) {
		const reason = err instanceof Error ? err.message : String(err);
		throw new AfterEffectsError(
			`After Effects couldn't queue the render in Media Encoder: ${reason}`,
		);
	}
	// Media Encoder has its own copy now, the user's items can go back to rendering
	resume(job);
	const start = Date.now();
	let lastSize: number | null = null;
	let lastChange = start;
	for (let tick = 1; ; tick++) {
		await sleep(1000);
		const size = await fileSize(path);
		if (tick % 10 === 0)
			console.log(`[PostPin] waiting for Media Encoder: ${state()}, file ${size}`);
		const now = Date.now();
		if (size !== lastSize) {
			lastSize = size;
			lastChange = now;
		} else if (size && (await isCompleteMp4(size, (o, l) => readAt(path, o, l)))) {
			return;
		}
		if (size === null && now - start > AME_START_MS) {
			throw new AfterEffectsError(
				"Media Encoder didn't get the render. Turn off “Render with Media Encoder” in the panel menu to render in After Effects.",
			);
		}
		if (size !== null && now - lastChange > AME_STALL_MS) {
			throw new AfterEffectsError("Media Encoder stopped writing the render");
		}
	}
}

async function exclusive<T>(run: () => Promise<T>): Promise<T> {
	if (rendering) throw new AfterEffectsError("After Effects is already rendering for PostPin");
	rendering = true;
	try {
		return await run();
	} finally {
		rendering = false;
	}
}

export function renderPreview(comp: CompItem, onProgress: (progress: RenderProgress) => void) {
	return exclusive(async () => {
		const { useMediaEncoder } = await settingsStore.read();
		const path = `${await outputFolder()}${sep}postpin-preview-${Date.now()}.mp4`;
		// neither After Effects nor Media Encoder report progress to PostPin: 0 until it's done
		onProgress({ percent: 0, estimatedTimeRemainingMs: 0 });
		const job = addJob(comp, (output) => {
			output.applyTemplate(previewTemplate(output.templates));
			setOutputPath(output, path);
		});
		try {
			if (useMediaEncoder && ae.project.renderQueue.canQueueInAME) {
				await renderInMediaEncoder(job, path);
			} else {
				await renderInAfterEffects(job);
			}
		} finally {
			cleanUp(job);
		}
		onProgress({ percent: 100, estimatedTimeRemainingMs: 0 });
		return path;
	});
}

/** Always in After Effects: Media Encoder doesn't take every output module */
export function renderToDisk(
	comp: CompItem,
	options: DiskRenderOptions,
	onProgress: (progress: RenderProgress) => void,
) {
	return exclusive(async () => {
		onProgress({ percent: 0, estimatedTimeRemainingMs: 0 });
		const job = addJob(comp, (output) => {
			if (!output.templates.includes(options.preset)) {
				throw new AfterEffectsError(`After Effects has no output module “${options.preset}”`);
			}
			output.applyTemplate(options.preset);
			output.setSettings({
				"Output File Info": {
					"Base Path": options.targetDir,
					"File Template": `${options.filename || "[compName]"}.[fileExtension]`,
				},
			});
		});
		try {
			const path = await renderInAfterEffects(job);
			onProgress({ percent: 100, estimatedTimeRemainingMs: 0 });
			return path;
		} finally {
			cleanUp(job);
		}
	});
}

/** The output module templates, read from an item PostPin adds and removes right away */
export function renderPresets(comp: CompItem): string[] {
	return undoGroup("PostPin: Render presets", () => {
		const item = ae.project.renderQueue.items.add(comp);
		try {
			return visibleTemplates(item.outputModule(1).templates);
		} finally {
			item.remove();
		}
	});
}
