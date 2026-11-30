// EffectCraft (ArtCraft's After Effects-style compositor) over its desktop control channel, see
// craft/control.ts. The timeline is the active composition, PostPin's markers are its comp markers.
// EffectCraft is alpha and its commands have no version, so names and result shapes follow
// EffectCraft 0.26 (2026-11).

import type {
	DiskRenderOptions,
	NleBridge,
	NleMarker,
	PaletteColor,
	RenderProgress,
	SetMarkerResult,
} from "@postpin-io/plugin-core/bridge";
import { randomUUID } from "node:crypto";
import { readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createCraftControl } from "../craft/control";
import {
	assignMarkerIds,
	buildSnapshot,
	cuePointWith,
	dataForWrite,
	frameAt,
	frameRateOf,
	labelNumberOf,
	markerDataOf,
	nleIdOf,
	paletteOf,
	readMarkerIds,
	secondsAt,
	toComment,
	toNleMarker,
	LAYERS_SCRIPT,
	readMediaTimings,
	type CompInfo,
	type ListedMarker,
	type MediaTiming,
	type ScriptLayer,
} from "./convert";

export class EffectCraftError extends Error {}

const { execute } = createCraftControl({
	name: "EffectCraft",
	slug: "effectcraft",
	bundleId: "ai.storyteller.effectcraft",
	envPrefix: "EFFECTCRAFT",
	token: false,
	probe: "project.summary",
	error: EffectCraftError,
});

interface ProjectSummary {
	activeComp: number | null;
	/** the .ecproj, null while unsaved */
	path: string | null;
}

// ---------------------------------------------------------------------------------------------
// The active composition
// ---------------------------------------------------------------------------------------------

const summary = () => execute<ProjectSummary>("project.summary");

/** Runs After Effects-style JavaScript in EffectCraft; the code's value is a JSON string */
async function runScript<T>(code: string): Promise<T | null> {
	const reply = await execute<{ ok: boolean; result: unknown; error: { message: string } | null }>(
		"script.run",
		{ name: "PostPin", code },
	);
	if (!reply.ok) {
		throw new EffectCraftError(`EffectCraft: ${reply.error?.message ?? "the script failed"}`);
	}
	return typeof reply.result === "string" ? (JSON.parse(reply.result) as T | null) : null;
}

// The Start Timecode isn't in comp.info, scripting has it (as After Effects' displayStartTime)
async function compTiming(compId: number) {
	const timing = await runScript<{ start: number; dropFrame: boolean }>(
		`JSON.stringify((function (c) { return c ? { start: c.displayStartTime, dropFrame: c.dropFrame === true } : null; })(app.project.itemByID(${compId})))`,
	);
	if (!timing) throw new EffectCraftError("The composition is gone from the EffectCraft project");
	return timing;
}

interface Active {
	project: ProjectSummary;
	comp: CompInfo;
	rate: ReturnType<typeof frameRateOf>;
	/** absolute frame of the comp's start */
	startFrame: number;
}

async function active(): Promise<Active> {
	const project = await summary();
	if (project.activeComp === null) {
		throw new EffectCraftError("Open a composition in EffectCraft first");
	}
	return withComp(project, project.activeComp);
}

async function withComp(project: ProjectSummary, compId: number): Promise<Active> {
	const [comp, timing] = await Promise.all([
		execute<CompInfo>("comp.info", { comp: compId }),
		compTiming(compId),
	]);
	const rate = frameRateOf(comp.frameRate, timing.dropFrame);
	return { project, comp, rate, startFrame: frameAt(timing.start, rate) };
}

// A project saved under a new name counts as a new project, EffectCraft has no stable project id
function projectIdOf(project: ProjectSummary) {
	if (!project.path) throw new EffectCraftError("Save the EffectCraft project first");
	return project.path;
}

/**
 * The active comp's markers. markers.list and markers.set only work on the active comp, so a write
 * first checks that it's still the comp PostPin read.
 */
async function listMarkers(compId: number): Promise<ListedMarker[]> {
	const project = await summary();
	if (project.activeComp !== compId) {
		throw new EffectCraftError(
			"Another composition became active in EffectCraft. Switch back to it, or reload PostPin.",
		);
	}
	return execute<ListedMarker[]>("markers.list");
}

async function palette(): Promise<PaletteColor[]> {
	try {
		return paletteOf(await execute("prefs.get", { key: "labels" }));
	} catch {
		return paletteOf(null);
	}
}

// ---------------------------------------------------------------------------------------------
// Markers
// ---------------------------------------------------------------------------------------------

async function getMarkers(): Promise<NleMarker[]> {
	const ctx = await active();
	const [listed, colors] = await Promise.all([listMarkers(ctx.comp.id), palette()]);
	const ids = assignMarkerIds(
		listed.map((marker) => ({ frame: frameAt(marker.time, ctx.rate), data: markerDataOf(marker) })),
	);

	// New ids go into the markers as one undo step. A set moves the marker behind the others at its
	// time, which only shifts markers from its own index on, so going from the last one back keeps
	// every index right.
	const steps = listed
		.map((marker, i) => ({ marker, ids: ids[i]! }))
		.filter(({ ids }) => ids.changed)
		.sort((a, b) => b.marker.index - a.marker.index)
		.map(({ marker, ids }) => ({
			command: "markers.set",
			params: { index: marker.index, cuePoint: cuePointWith(marker.cuePoint, ids.customData) },
		}));
	if (steps.length > 0) {
		await execute("engine.batch", { label: "PostPin Marker IDs", steps });
	}

	return listed.map((marker, i) => toNleMarker(marker, ids[i]!, ctx.rate, ctx.startFrame, colors));
}

async function setMarkers(list: NleMarker[]): Promise<SetMarkerResult[]> {
	const ctx = await active();
	const colors = await palette();
	const results: SetMarkerResult[] = [];
	// One at a time, each its own undo step: every write can change the other markers' indices
	for (const marker of list) {
		try {
			const frame = marker.frame - ctx.startFrame;
			if (frame < 0)
				throw new EffectCraftError("The marker is before the start of the composition");
			const byId = readMarkerIds(await listMarkers(ctx.comp.id));
			const existing = marker.nleId ? byId.get(marker.nleId) : undefined;
			// A marker restored from a backup brings its id, unless another marker has it
			const ownId = nleIdOf(marker.customData);
			const nleId = existing ? marker.nleId! : ownId && !byId.has(ownId) ? ownId : randomUUID();
			const fields = {
				time: secondsAt(frame, ctx.rate),
				comment: toComment(marker.title, marker.description),
				label: labelNumberOf(marker.color, colors),
				...(marker.duration !== undefined && {
					duration: secondsAt(marker.duration, ctx.rate),
				}),
				cuePoint: cuePointWith(
					existing?.cuePoint ?? null,
					dataForWrite(
						marker.customData ?? (existing ? markerDataOf(existing) : null),
						nleId,
						frame,
					),
				),
			};
			await execute(
				"markers.set",
				existing ? { index: existing.index, ...fields } : { new: true, duration: 0, ...fields },
			);
			results.push({ nleId });
		} catch (err) {
			results.push({ nleId: null, error: err instanceof Error ? err.message : String(err) });
		}
	}
	return results;
}

async function removeMarkers(nleIds: string[]) {
	const ctx = await active();
	const byId = readMarkerIds(await listMarkers(ctx.comp.id));
	// Last index first, so the ones still to delete keep theirs; one undo step
	const steps = nleIds
		.flatMap((nleId) => byId.get(nleId) ?? [])
		.map((marker) => marker.index)
		.sort((a, b) => b - a)
		.map((index) => ({ command: "markers.delete", params: { index } }));
	if (steps.length > 0) {
		await execute("engine.batch", { label: "PostPin: Remove Markers", steps });
	}
}

async function clearMarkers() {
	const { comp } = await active();
	await execute("comp.deleteAllMarkers", { comp: comp.id });
}

// ---------------------------------------------------------------------------------------------
// Rendering through the Render Queue
// ---------------------------------------------------------------------------------------------

interface QueueItem {
	id: number;
	render: boolean;
	status: string;
	statusLabel: string;
	outputPath: string | null;
	last_output: string | null;
	logPath: string | null;
}

interface QueueState {
	items: QueueItem[];
	rendering: boolean;
	progress: { done: number; total: number; remaining: number | null; finished: boolean } | null;
}

let rendering = false;

/**
 * Renders one new Render Queue item and removes it again. The user's own items stay in the queue
 * but don't render along: their Render checkboxes are off meanwhile and come back afterwards.
 * The item renders the whole comp with Best Settings; `settings` go to renderQueue.add, and
 * `configure` sets up the rest. The result is the written file.
 */
async function renderItem(
	compId: number,
	settings: object,
	configure: (item: number) => Promise<void>,
	onProgress: (progress: RenderProgress) => void,
): Promise<string> {
	if (rendering) throw new EffectCraftError("EffectCraft is already rendering for PostPin");
	rendering = true;
	let item: number | null = null;
	const paused: number[] = [];
	try {
		const before = await execute<QueueState>("renderQueue.list");
		if (before.rendering) {
			throw new EffectCraftError("EffectCraft is rendering. Wait until it's done, then try again.");
		}
		onProgress({ percent: 0, estimatedTimeRemainingMs: 0 });
		const added = await execute<{ id: number }>("renderQueue.add", {
			comp: compId,
			template: "Best Settings",
			timeSpan: "comp",
			...settings,
		});
		item = added.id;
		await configure(item);
		for (const other of before.items) {
			if (other.render && other.status === "Queued") {
				await execute("renderQueue.setRender", { item: other.id, render: false });
				paused.push(other.id);
			}
		}
		// wait: false, a long render would run into the channel's 60 s request timeout
		await execute("renderQueue.render", { wait: false });
		for (;;) {
			await new Promise((resolve) => setTimeout(resolve, 500));
			const state = await execute<QueueState>("renderQueue.list");
			const entry = state.items.find((entry) => entry.id === item);
			if (!entry) throw new EffectCraftError("PostPin's item disappeared from the Render Queue");
			if (entry.status === "Done") {
				onProgress({ percent: 100, estimatedTimeRemainingMs: 0 });
				const file = entry.last_output ?? entry.outputPath;
				if (!file) throw new EffectCraftError("EffectCraft didn't say where it rendered to");
				return file;
			}
			if (entry.status !== "Queued" && entry.status !== "Rendering") {
				const log = entry.logPath ? ` (see ${entry.logPath})` : "";
				throw new EffectCraftError(`EffectCraft's render ended with “${entry.statusLabel}”${log}`);
			}
			const progress = state.progress;
			if (progress && progress.total > 0) {
				onProgress({
					percent: Math.min(99, Math.round((progress.done / progress.total) * 100)),
					estimatedTimeRemainingMs: Math.round((progress.remaining ?? 0) * 1000),
				});
			}
		}
	} finally {
		rendering = false;
		await cleanUp(item, paused);
	}
}

async function cleanUp(item: number | null, paused: number[]) {
	try {
		if (item !== null) {
			const state = await execute<QueueState>("renderQueue.list");
			if (state.rendering) await execute("renderQueue.stop");
			await execute("renderQueue.remove", { item });
		}
		for (const id of paused) await execute("renderQueue.setRender", { item: id, render: true });
	} catch {
		// EffectCraft quit or the user changed the queue meanwhile, nothing left to put back
	}
}

async function renderPreview(onProgress: (progress: RenderProgress) => void) {
	const { comp } = await active();
	const file = path.join(os.tmpdir(), `postpin-preview-${Date.now()}.mp4`);
	return renderItem(
		comp.id,
		{ resolution: "full", format: "h264", channels: "rgb", audio: "auto", output: file },
		async () => {},
		onProgress,
	);
}

interface Templates {
	outputModules: { name: string }[];
}

async function getRenderPresets() {
	const templates = await execute<Templates>("renderQueue.templates");
	return templates.outputModules.map((template) => template.name);
}

async function renderToDisk(
	options: DiskRenderOptions,
	onProgress: (progress: RenderProgress) => void,
) {
	const { comp } = await active();
	// EffectCraft fills in the extension of the template's format
	const name = options.filename || "[compName]";
	return renderItem(
		comp.id,
		{},
		async (item) => {
			await execute("renderQueue.applyTemplate", { item, outputModule: options.preset });
			await execute("renderQueue.setOutput", {
				item,
				path: path.join(options.targetDir, `${name}.[fileExtension]`),
			});
		},
		onProgress,
	);
}

// ---------------------------------------------------------------------------------------------
// Timeline snapshot
// ---------------------------------------------------------------------------------------------

async function buildTimelineSnapshot() {
	const ctx = await active();
	const [layers, colors, mediaTimings] = await Promise.all([
		runScript<ScriptLayer[]>(LAYERS_SCRIPT.replace("%COMP%", String(ctx.comp.id))),
		palette(),
		otioMediaTimings(ctx.comp.id),
	]);
	if (!layers) throw new EffectCraftError("The composition is gone from the EffectCraft project");
	return buildSnapshot(layers, ctx.comp, ctx.rate, ctx.startFrame, colors, mediaTimings);
}

// Footage rates and timecodes, best effort: without them the files count from 00:00:00:00
async function otioMediaTimings(compId: number): Promise<Map<string, MediaTiming>> {
	const file = path.join(os.tmpdir(), `postpin-effectcraft-${randomUUID()}.otio`);
	try {
		await execute("file.exportTimeline", {
			comp: compId,
			path: file,
			format: "otio",
			prerender: "none",
		});
		const otio: unknown = JSON.parse(await readFile(file, "utf8"));
		// target_url is relative to the export's folder
		const base = pathToFileURL(path.dirname(file) + path.sep);
		return readMediaTimings(otio, (url) => {
			try {
				const resolved = new URL(url, base);
				return resolved.protocol === "file:" ? fileURLToPath(resolved) : null;
			} catch {
				return null;
			}
		});
	} catch {
		return new Map();
	} finally {
		await rm(file, { force: true });
	}
}

export function createEffectCraftAdapter(): NleBridge {
	return {
		getCapabilities: async () => ({
			hostName: "EffectCraft",
			palette: await palette(),
			renderPresets: true,
			renderToDisk: true,
			snapshotClips: true,
			customMarkerData: true,
		}),
		getProjectId: async () => projectIdOf(await summary()),
		getTimelineInfo: async () => {
			const project = await summary();
			if (project.activeComp === null) return null;
			const { comp, startFrame } = await withComp(project, project.activeComp);
			const projectId = projectIdOf(project);
			return {
				id: String(comp.id),
				name: comp.name,
				projectId,
				projectName: path.basename(projectId, path.extname(projectId)),
				startFrame,
			};
		},
		getMarkers,
		setMarkers,
		removeMarkers,
		clearMarkers,
		getRenderPresets,
		renderPreview,
		renderToDisk,
		buildTimelineSnapshot,
	};
}
