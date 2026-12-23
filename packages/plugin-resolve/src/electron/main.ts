// NOTE: Follow the security guide while implementing plugin app https://www.electronjs.org/docs/tutorial/security

import { app, BrowserWindow } from "electron";
import path from "path";
import os from "os";
// @ts-ignore
import WorkflowIntegrationModule from "./WorkflowIntegration.node";
import type {
	MarkerColor,
	MarkerInfo,
	MarkInOutRange,
	MediaPoolItem,
	Project,
	ProjectManager,
	RenderSettings,
	Resolve,
	Timeline,
	TimelineItem,
	WorkflowIntegrationModule as WI,
} from "./resolve";
import { setTimeout as sleep } from "timers/promises";
import { stringifyPostPinData } from "@postpin-io/plugin-core/customData";
import { formatTimecode, parseTimecode } from "@postpin-io/shared/logic/timecode";
import {
	assignMarkerIds,
	fromResolveDuration,
	newMarkerData,
	readMarkerIds,
	readPlacement,
	replacedMarkerData,
	toResolveDuration,
} from "./markerIds";
import { KEY_OFFSETS, measureKeyOffset } from "./markerKeys";
import { withRenderSettings } from "./renderSettings";
import { CLIP_PALETTE, MARKER_PALETTE } from "./palette";
import type {
	Clip,
	FrameRate,
	MediaItem,
	TimelineSnapshot,
	Track,
} from "@postpin-io/shared/types/TimelineSnapshot";
import type {
	DiskRenderOptions,
	FrameRange,
	NleBridge,
	NleMarker,
	SetMarkerResult,
	RenderProgress,
	RenderRangeInfo,
} from "@postpin-io/plugin-core/bridge";
import { createWindow, exposeHostBridge, exposeNleBridge } from "@postpin-io/plugin-electron/main";

declare const DEV_SERVER_URL: string;
declare const DEFAULT_SERVER_URL: string;

const PLUGIN_ID = "io.postpin.plugin.resolve";
const CLIENT_ID = "io.postpin.plugin.resolve";

const WorkflowIntegration: WI = WorkflowIntegrationModule;

// The oldest Resolve with the promise API and Electron 36. Which calls older versions lack:
// `pnpm resolve-api` (scripts/extract-resolve-api.sh); those calls go through has().
const MIN_RESOLVE_VERSION = [20, 1];

// Cached as promises, so concurrent first calls share one initialization of the native module.
// A failed (null) result isn't kept, so the next call tries again; a too old Resolve stays rejected.
let resolvePromise: Promise<Resolve | null> | null = null;
let projectManagerPromise: Promise<ProjectManager | null> | null = null;
// Set when the window closes. Resolve unloads the plugin then and never answers another Initialize:
// one sent by a call still running (a render, a poll) would block a libuv thread for good, and
// Node waits for it on quit, so the process would hang as "not responding".
let closing = false;

// An object from Resolve only has the methods its Resolve version knows, newer ones are undefined
function has<T extends object>(object: T, method: keyof T) {
	return typeof object[method] === "function";
}

function isOlder(version: number[], than: number[]) {
	for (const [i, part] of than.entries()) {
		const own = version[i] ?? 0;
		if (own !== part) return own < part;
	}
	return false;
}

async function checkResolveVersion(resolve: Resolve) {
	const version = await orNull(() => resolve.GetVersion());
	if (version && isOlder(version.slice(0, 3) as number[], MIN_RESOLVE_VERSION)) {
		const found = (await orNull(() => resolve.GetVersionString())) ?? version.slice(0, 3).join(".");
		throw new Error(
			`The plugin needs DaVinci Resolve ${MIN_RESOLVE_VERSION.join(".")} or newer, this is ${found}`,
		);
	}
}

// Initialize Resolve interface and returns Resolve object.
async function initResolveInterface() {
	const isSuccess = await WorkflowIntegration.InitializePromise(PLUGIN_ID);
	if (!isSuccess) {
		console.log("Error: Failed to initialize Resolve interface!");
		return null;
	}

	// GetResolve() returns a blocking API: its calls never yield to the event loop, so IPC events
	// and window repaints stall until a long job finishes. The promise API runs calls asynchronously.
	const resolve = await WorkflowIntegration.GetResolvePromise();
	if (!resolve) {
		console.log("Error: Failed to get Resolve object!");
		return null;
	}

	await checkResolveVersion(resolve);
	return resolve;
}

// Cleanup Resolve interface.
function cleanup() {
	closing = true;
	const isSuccess = WorkflowIntegration.CleanUp();
	if (!isSuccess) {
		console.log("Error: Failed to cleanup Resolve interface!");
	}

	resolvePromise = null;
	projectManagerPromise = null;
}

// Gets Resolve object.
function getResolve() {
	if (closing) return Promise.resolve(null);
	resolvePromise ??= initResolveInterface().then((resolve) => {
		if (!resolve) resolvePromise = null;
		return resolve;
	});
	return resolvePromise;
}

// Gets project manager object.
function getProjectManager() {
	projectManagerPromise ??= (async () => {
		const resolve = await getResolve();
		const projectManager = resolve ? ((await resolve.GetProjectManager()) ?? null) : null;
		if (!projectManager) {
			console.log("Error: Failed to get ProjectManager object!");
			projectManagerPromise = null;
		}
		return projectManager;
	})();
	return projectManagerPromise;
}

// Gets current project object.
async function getCurrentProject() {
	const projectManager = await getProjectManager();
	if (!projectManager) return null;

	const project = await projectManager.GetCurrentProject();
	if (!project) {
		console.log("Error: Failed to get current project object!");
	}

	return project;
}

async function getCurrentTimeline() {
	const project = await getCurrentProject();
	if (!project) throw new Error("No project open in Resolve");

	const timeline = await project.GetCurrentTimeline();
	if (!timeline) throw new Error("No timeline open in Resolve");

	return timeline;
}

// Resolve API calls can throw synchronously on an error response, so `.catch()` on the
// returned value isn't enough; try/await covers both sync throws and rejections.
async function orNull<T>(call: () => Promise<T>): Promise<T | null> {
	try {
		return await call().catch(() => null);
	} catch {
		return null;
	}
}

// Timeline.GetSettings() is new in Resolve 21.1, before it GetSetting() without a name returned all
async function getTimelineSettings(timeline: Timeline) {
	return has(timeline, "GetSettings") ? await timeline.GetSettings() : await timeline.GetSetting();
}

// The timeline's first frame as a JPEG data URL. Timeline.ExportFrame is new in Resolve 21.1.2,
// older versions show no thumbnail.
async function exportThumbnail(timeline: Timeline) {
	if (!has(timeline, "ExportFrame")) return undefined;
	const frame = await orNull(() => timeline.ExportFrame(0, { encodedImageFormat: "jpg" }));
	return frame?.data ? `data:image/jpeg;base64,${frame.data}` : undefined;
}

// Resolve returns frame rates as rounded decimals, e.g. 23.976 for 24000/1001.
function toFrameRate(fps: number, dropFrame: boolean): FrameRate {
	const nominal = Math.round(fps);
	if (Math.abs(fps - nominal) < 0.001) {
		return { fpsNumerator: nominal, fpsDenominator: 1, dropFrame };
	}
	const ntsc = Math.round(fps * 1.001);
	if (Math.abs(fps - (ntsc * 1000) / 1001) < 0.001) {
		return { fpsNumerator: ntsc * 1000, fpsDenominator: 1001, dropFrame };
	}
	return { fpsNumerator: Math.round(fps * 1000), fpsDenominator: 1000, dropFrame };
}

async function timelineFrameRate(timeline: Timeline) {
	const settings = await getTimelineSettings(timeline);
	return toFrameRate(
		Number(settings.timelineFrameRate),
		settings.timelineDropFrameTimecode === "1",
	);
}

// The frame rate of the timeline the playhead was last read on: the plugin asks several times a
// second, and reading all settings each time would be the expensive part
let playheadRate: { timelineId: string; rate: FrameRate } | null = null;

// Resolve has the playhead only as a timecode, absolute like the bridge frames
async function getPlayhead() {
	const project = await getCurrentProject();
	const timeline = project && (await project.GetCurrentTimeline());
	if (!timeline) return null;
	const timelineId = await timeline.GetUniqueId();
	if (playheadRate?.timelineId !== timelineId) {
		playheadRate = { timelineId, rate: await timelineFrameRate(timeline) };
	}
	const timecode = await timeline.GetCurrentTimecode();
	return timecode ? parseTimecode(timecode, playheadRate.rate) : null;
}

const RENDER_POLL_INTERVAL_MS = 500;

async function waitForRenderJob(
	project: Project,
	jobId: string,
	onProgress: (progress: RenderProgress) => void,
) {
	while (true) {
		const status = await project.GetRenderJobStatus(jobId);
		if (!status?.JobStatus) throw new Error(`Render job ${jobId} not found`);

		switch (status.JobStatus) {
			case "Complete":
				onProgress({ percent: 100, estimatedTimeRemainingMs: 0 });
				return;
			case "Failed":
			case "Cancelled":
			case "Background Render Cancelled":
				throw new Error(
					`Render ${status.JobStatus.toLowerCase()}${status.Error ? `: ${status.Error}` : ""}`,
				);
			case "Rendering":
				onProgress({
					percent: status.CompletionPercentage ?? 0,
					estimatedTimeRemainingMs: status.EstimatedTimeRemainingInMs ?? 0,
				});
		}

		await sleep(RENDER_POLL_INTERVAL_MS);
	}
}

// SetRenderSettings returns false if any single key is rejected, without saying which.
// On failure, apply the keys one by one so the error names the rejected ones.
async function applyRenderSettings(project: Project, settings: Partial<RenderSettings>) {
	if (await project.SetRenderSettings(settings)) return;

	const rejected: string[] = [];
	for (const [key, value] of Object.entries(settings)) {
		if (!(await orNull(() => project.SetRenderSettings({ [key]: value })))) {
			rejected.push(`${key}=${JSON.stringify(value)}`);
		}
	}
	throw new Error(`Resolve rejected render settings: ${rejected.join(", ") || "unknown"}`);
}

// A mark range from GetMarkInOut(), which is empty without marks
const isMarked = (range: Partial<MarkInOutRange> | undefined): range is MarkInOutRange =>
	typeof range?.in === "number" && typeof range.out === "number";

// The timeline's length and In/Out points. GetMarkInOut() counts from the timeline's first frame and
// includes the Out frame, the bridge's ranges are absolute and end after it.
async function getRenderRange(): Promise<RenderRangeInfo | null> {
	const project = await getCurrentProject();
	const timeline = project && (await project.GetCurrentTimeline());
	if (!timeline) return null;
	const [start, end, frameRate, marks, settings] = await Promise.all([
		timeline.GetStartFrame(),
		timeline.GetEndFrame(),
		timelineFrameRate(timeline),
		timeline.GetMarkInOut(),
		getTimelineSettings(timeline),
	]);
	const mark = isMarked(marks.video) ? marks.video : isMarked(marks.audio) ? marks.audio : null;
	return {
		frameRate,
		timeline: { start, end },
		inOut:
			mark && mark.out >= mark.in ? { start: start + mark.in, end: start + mark.out + 1 } : null,
		renderWarning: renderWarning(settings),
	};
}

/**
 * The size Resolve outputs the timeline at. With a separate output resolution (Output Scaling,
 * "Match timeline settings" off), e.g. a scope timeline in a 16:9 container, that one is what the
 * picture is laid out for: rendering at the timeline resolution instead skips the output scaling,
 * and the container is lost.
 */
function outputResolution(settings: {
	timelineResolutionWidth: string;
	timelineResolutionHeight: string;
	timelineOutputResMatchTimelineRes?: string;
	timelineOutputResolutionWidth?: string;
	timelineOutputResolutionHeight?: string;
	timelineOutputResMismatchBehavior?: string;
}) {
	const timeline = {
		width: Number(settings.timelineResolutionWidth),
		height: Number(settings.timelineResolutionHeight),
	};
	const separate = settings.timelineOutputResMatchTimelineRes === "0";
	const output = {
		width: Number((separate && settings.timelineOutputResolutionWidth) || timeline.width),
		height: Number((separate && settings.timelineOutputResolutionHeight) || timeline.height),
	};
	// "Stretch frame to all corners" distorts the picture when the output has another shape
	const stretched =
		separate &&
		settings.timelineOutputResMismatchBehavior === "stretch" &&
		!!timeline.width &&
		!!timeline.height &&
		!!output.width &&
		!!output.height &&
		Math.abs(timeline.width / timeline.height / (output.width / output.height) - 1) > 0.01;
	return { timeline, output, stretched };
}

// Shown in the Upload tab before the render: the upload renders what Resolve outputs, distortion included
function renderWarning(settings: Parameters<typeof outputResolution>[0]) {
	const { timeline, output, stretched } = outputResolution(settings);
	if (!stretched) return undefined;
	return (
		`Resolve stretches this ${timeline.width} × ${timeline.height} timeline into its ` +
		`${output.width} × ${output.height} output resolution, so the picture renders distorted. ` +
		`Check Timeline Settings → Output Scaling → Mismatched resolution files ` +
		`("Stretch frame to all corners").`
	);
}

/**
 * The render settings for a part of the timeline. Resolve takes them as the timeline's In/Out
 * points too: the returned function puts the user's back after rendering.
 */
async function rangeSettings(
	timeline: Timeline,
	range: FrameRange | undefined,
): Promise<{ settings: Partial<RenderSettings>; restoreMarks: () => Promise<void> }> {
	const marks = await timeline.GetMarkInOut();
	return {
		settings: range
			? { SelectAllFrames: false, MarkIn: range.start, MarkOut: range.end - 1 }
			: { SelectAllFrames: true },
		restoreMarks: async () => {
			await timeline.ClearMarkInOut("all");
			for (const type of ["video", "audio"] as const) {
				const mark = marks[type];
				if (isMarked(mark)) await timeline.SetMarkInOut(mark.in, mark.out, type);
			}
		},
	};
}

// Renders the current timeline as an H.265 MP4 at its output resolution and frame rate and
// returns the output file path. Resolution, frame rate and range are set explicitly, since
// Resolve keeps whatever the user last selected on the Deliver page for every setting we don't pass.
async function renderPreview(
	targetDirPath: string,
	targetClipName: string,
	onProgress: (progress: RenderProgress) => void,
	range?: FrameRange,
) {
	const project = await getCurrentProject();
	if (!project) throw new Error("No project open in Resolve");

	const timeline = await project.GetCurrentTimeline();
	if (!timeline) throw new Error("No timeline open in Resolve");

	if (await project.IsRenderingInProgress()) throw new Error("Resolve is already rendering");

	const settings = await getTimelineSettings(timeline);

	const { width, height } = outputResolution(settings).output;
	const frameRate = Number(settings.timelineFrameRate);
	if (!width || !height || !frameRate) throw new Error("Failed to read timeline settings");

	const { settings: rangeSet, restoreMarks } = await rangeSettings(timeline, range);
	return runRenderJob(
		project,
		onProgress,
		async () => {
			if (!(await project.SetCurrentRenderMode(1)))
				throw new Error("Failed to set single clip render mode");
			if (!(await project.SetCurrentRenderFormatAndCodec("mp4", "H265"))) {
				const codecs = Object.values((await orNull(() => project.GetRenderCodecs("mp4"))) ?? {});
				throw new Error(
					`Resolve can't render MP4/H.265 (available MP4 codecs: ${codecs.join(", ") || "none"})`,
				);
			}
			await applyRenderSettings(project, {
				...rangeSet,
				TargetDir: targetDirPath,
				CustomName: targetClipName,
				ExportVideo: true,
				ExportAudio: true,
				FormatWidth: width,
				FormatHeight: height,
				FrameRate: frameRate,
			});
		},
		restoreMarks,
	);
}

// Resolve reapplies the job's settings when rendering, including its folder and range.
// Restore the user's settings only after the job has finished and left the queue.
async function runRenderJob(
	project: Project,
	onProgress: (progress: RenderProgress) => void,
	configure: () => Promise<void>,
	restoreMarks: () => Promise<void>,
) {
	return withRenderSettings(
		project,
		() => app.getPath("videos"),
		async () => {
			await configure();
			const jobId = await project.AddRenderJob();
			if (!jobId) throw new Error("Failed to add render job");

			try {
				const job = (await project.GetRenderJobList())?.find((j) => j.JobId === jobId);
				if (!job) throw new Error(`Render job ${jobId} not found`);
				const outputPath = path.join(job.TargetDir, job.OutputFilename);

				onProgress({ percent: 0, estimatedTimeRemainingMs: 0 });
				if (!(await project.StartRendering([jobId]))) throw new Error("Failed to start rendering");
				await waitForRenderJob(project, jobId, onProgress);

				return outputPath;
			} finally {
				// Keep the user's render queue clean
				await orNull(() => project.DeleteRenderJob(jobId));
			}
		},
	).finally(restoreMarks);
}

// Renders the current timeline with one of the user's render presets into a folder of their
// choice, e.g. a master next to the upload. Format, codec and the rest come from the preset.
async function renderToDisk(
	{ preset, targetDir, filename, range }: DiskRenderOptions,
	onProgress: (progress: RenderProgress) => void,
) {
	const project = await getCurrentProject();
	if (!project) throw new Error("No project open in Resolve");
	const timeline = await project.GetCurrentTimeline();
	if (!timeline) throw new Error("No timeline open in Resolve");
	if (await project.IsRenderingInProgress()) throw new Error("Resolve is already rendering");

	const { settings: rangeSet, restoreMarks } = await rangeSettings(timeline, range);
	return runRenderJob(
		project,
		onProgress,
		async () => {
			if (!(await project.LoadRenderPreset(preset))) {
				throw new Error(`Resolve couldn't load the render preset "${preset}"`);
			}
			// without a name Resolve keeps the one from the preset
			await applyRenderSettings(project, {
				...rangeSet,
				TargetDir: targetDir,
				...(filename && { CustomName: filename }),
			});
		},
		restoreMarks,
	);
}

async function buildTimelineSnapshot(): Promise<TimelineSnapshot | null> {
	const project = await getCurrentProject();
	if (!project) return null;

	const timeline = await project.GetCurrentTimeline();
	if (!timeline) return null;

	const settings = await getTimelineSettings(timeline);
	const frameRate = toFrameRate(
		Number(settings.timelineFrameRate),
		settings.timelineDropFrameTimecode === "1",
	);
	const fps = (rate: FrameRate) => rate.fpsNumerator / rate.fpsDenominator;

	const mediaItems = new Map<string, MediaItem>();
	const convertMedia = async (media: MediaPoolItem) => {
		const id = await media.GetUniqueId();
		const props = await media.GetClipProperty();
		const mediaFps = Number(props.FPS);
		const mediaItem: MediaItem = {
			id,
			name: await media.GetName(),
			type: props.Type === "Audio" ? "audio" : "video",
			filePath: props["File Path"],
			// Audio-only media has no frame rate of its own
			frameRate: mediaFps > 0 ? toFrameRate(mediaFps, props["Drop frame"] === "1") : frameRate,
			startTimecode: props["Start TC"],
			metadata: await media.GetMetadata(),
		};
		mediaItems.set(id, mediaItem);
		return mediaItem;
	};

	const convertClip = async (item: TimelineItem): Promise<Clip | null> => {
		if (!(await item.GetClipEnabled())) return null;

		const durationFrameCount = Math.round(await item.GetDuration(true));
		const mediaPoolItem = await orNull(async () => await item.GetMediaPoolItem());
		const media = mediaPoolItem && (await convertMedia(mediaPoolItem));

		let sourceStartFrameIndex = null;
		let speed = 1;
		if (media) {
			// Source times are seconds since the media's 00:00:00:00, which makes them absolute.
			// GetSourceStartFrame() is relative to the media start and sometimes off by a frame.
			const sourceStart = await item.GetSourceStartTime();
			const sourceEnd = await item.GetSourceEndTime();
			sourceStartFrameIndex = Math.floor(sourceStart * fps(media.frameRate) + 0.001);
			// The API has no speed or retime curve, so speed is the average over the clip.
			const timelineSeconds = durationFrameCount / fps(frameRate);
			speed = Math.round(((sourceEnd - sourceStart) / timelineSeconds) * 1e4) / 1e4;
		}

		const colorName = await item.GetClipColor();

		return {
			id: await item.GetUniqueId(),
			name: await item.GetName(),
			mediaId: media?.id ?? null,
			startFrameIndex: Math.round(await item.GetStart(true)),
			durationFrameCount,
			sourceStartFrameIndex,
			speed,
			metadata: {},
			color: colorName ? { name: colorName, hex: CLIP_PALETTE[colorName] } : null,
		};
	};

	const tracks = (
		await Promise.all(
			(["video", "audio"] as const).map(async (type) => {
				const trackCount = await timeline.GetTrackCount(type);
				return await Promise.all(
					// Resolve track indices are 1-based
					Array.from({ length: trackCount }, async (_, i): Promise<Track> => {
						const index = i + 1;
						const items = (await timeline.GetIsTrackEnabled(type, index))
							? await timeline.GetItemListInTrack(type, index)
							: [];
						const clips = await Promise.all(items.map(convertClip));
						return {
							id: `${type}${index}`,
							type,
							name: await timeline.GetTrackName(type, index),
							clips: clips.filter((clip) => clip !== null),
						};
					}),
				);
			}),
		)
	).flat();

	// GetEndFrame() is exclusive, it equals the last clip's GetEnd()
	const startFrameIndex = await timeline.GetStartFrame();
	return {
		id: await timeline.GetUniqueId(),
		name: await timeline.GetName(),
		tracks,
		mediaItems: [...mediaItems.values()],
		frameRate,
		startFrameIndex,
		durationFrameCount: (await timeline.GetEndFrame()) - startFrameIndex,
		metadata: {},
	};
}

// Resolve throws instead of returning false for some failures, e.g. when no marker is at the frame.
// Tries twice: right after other marker calls Resolve sometimes doesn't find the marker yet.
async function updateMarkerCustomData(timeline: Timeline, frame: number, customData: string) {
	for (let attempt = 0; attempt < 2; attempt++) {
		try {
			if (await timeline.UpdateMarkerCustomData(frame, customData)) return true;
		} catch (error) {
			if (attempt === 1) console.warn(`Couldn't store the marker id at frame ${frame}:`, error);
		}
	}
	return false;
}

// The timeline's markers with their real frames (relative to the timeline start). GetMarkers()
// keys can be off by one, the offset is measured on every call instead of assumed (markerKeys.ts).
// With probe, a timeline whose markers have no custom data yet gets a test value written to one
// marker to measure it.
async function listMarkers(timeline: Timeline, { probe }: { probe: boolean }) {
	const read = async () =>
		Object.entries((await timeline.GetMarkers()) ?? {}).map(([key, info]) => ({
			key: Number(key),
			info,
		}));
	let entries = await read();
	let offset = await measureKeyOffset(
		entries.map(({ key, info }) => ({ key, customData: info.customData || null })),
		{
			updateCustomData: (frame, customData) => updateMarkerCustomData(timeline, frame, customData),
			read: async () =>
				(await read()).map(({ key, info }) => ({ key, customData: info.customData || null })),
			token: () => stringifyPostPinData({ probe: crypto.randomUUID() }),
		},
	);

	if (offset === null && probe && entries[0]) {
		const token = stringifyPostPinData({ probe: crypto.randomUUID() });
		const written = await writeNear(timeline, entries[0].key, token);
		if (written !== null) {
			entries = await read();
			const found = entries.find((e) => e.info.customData === token);
			if (found) offset = written - found.key;
		}
	}

	return entries.map(({ key, info }) => ({ frame: key + (offset ?? 0), info }));
}

// Writes custom data at the first frame near key that has a marker, returns that frame
async function writeNear(timeline: Timeline, key: number, customData: string) {
	for (const offset of KEY_OFFSETS) {
		if (await updateMarkerCustomData(timeline, key + offset, customData)) return key + offset;
	}
	return null;
}

// Like UpdateMarkerCustomData, AddMarker can throw instead of returning false
async function addMarker(timeline: Timeline, frame: number, marker: MarkerInfo) {
	try {
		return await timeline.AddMarker(
			frame,
			marker.color,
			marker.name,
			marker.note,
			marker.duration,
			marker.customData || undefined,
		);
	} catch (error) {
		console.warn(`Couldn't add a marker at frame ${frame}:`, error);
		return false;
	}
}

/** How many frames later a marker may go when its own frame is taken */
const MAX_FRAME_SHIFT = 10;

// Resolve takes one marker per frame (PostPin has several, e.g. from different reviewers), so a
// marker whose frame is taken goes on the next free one. build gives the marker for a frame.
// Returns the marker's id, or null when it couldn't be placed.
async function addNear(
	timeline: Timeline,
	frame: number,
	build: (frame: number) => { nleId: string; info: MarkerInfo },
) {
	for (let at = frame; at <= frame + MAX_FRAME_SHIFT; at++) {
		const { nleId, info } = build(at);
		if (await addMarker(timeline, at, info)) return nleId;
	}
	return null;
}

const resolveBridge: NleBridge = {
	getCapabilities: async () => ({
		hostName: "Resolve",
		palette: Object.entries(MARKER_PALETTE).map(([name, hex]) => ({ id: name, name, hex })),
		renderPresets: true,
		renderToDisk: true,
		snapshotClips: true,
		customMarkerData: true,
		seeks: true,
		readsPlayhead: true,
		rendersRange: true,
	}),
	getProjectId: async () => {
		const project = await getCurrentProject();
		if (!project) throw new Error("No project open in Resolve");

		return await project.GetUniqueId();
	},
	getTimelineInfo: async () => {
		const timeline = await getCurrentTimeline();
		if (!timeline) throw new Error("No timeline open in Resolve");
		const project = await getCurrentProject();
		if (!project) throw new Error("No project open in Resolve");
		return {
			id: await timeline.GetUniqueId(),
			name: await timeline.GetName(),
			projectId: await project.GetUniqueId(),
			projectName: await project.GetName(),
			thumbnailDataUrl: await exportThumbnail(timeline),
			startFrame: await timeline.GetStartFrame(),
		};
	},
	// Resolve marker frames are relative to the timeline start, bridge frames are absolute.
	// Ids live in the markers' custom data, see markerIds.ts.
	getMarkers: async () => {
		const timeline = await getCurrentTimeline();
		const [timelineId, startFrame] = await Promise.all([
			timeline.GetUniqueId(),
			timeline.GetStartFrame(),
		]);
		const entries = (await listMarkers(timeline, { probe: true })).map(({ frame, info }) => ({
			frame,
			marker: info,
		}));

		const withIds = assignMarkerIds(
			timelineId,
			entries.map(({ frame, marker }) => ({ frame, customData: marker.customData || null })),
		);

		// One at a time: parallel updates make Resolve report "No marker exists at the input FrameId"
		const result = [];
		for (const [i, { frame, marker }] of entries.entries()) {
			let { nleId, customData, changed } = withIds[i]!;
			if (changed && !(await updateMarkerCustomData(timeline, frame, customData ?? ""))) {
				// Without stored custom data the id wouldn't survive, fall back to the frame
				nleId = `${timelineId}:${frame}`;
				customData = marker.customData || null;
			}
			// A marker the plugin had to move or name reports its real frame and title
			const { pinnedFrame, untitled } = readPlacement(customData, frame, marker.name);
			result.push({
				nleId,
				title: untitled ? "" : marker.name,
				description: marker.note,
				frame: pinnedFrame ?? frame + startFrame,
				duration: fromResolveDuration(marker.duration),
				color: marker.color,
				customData,
			});
		}
		return result;
	},
	// Resolve can't edit a marker's name, color or note, so an update deletes and re-adds it
	setMarkers: async (markers) => {
		const timeline = await getCurrentTimeline();
		const [timelineId, startFrame, current] = await Promise.all([
			timeline.GetUniqueId(),
			timeline.GetStartFrame(),
			listMarkers(timeline, { probe: false }),
		]);
		const byId = readMarkerIds(
			timelineId,
			current.map(({ frame, info }) => ({ frame, customData: info.customData || null, info })),
		);
		const takenIds = new Set(byId.keys());

		// Remove the markers to update first, so markers moving onto each other's frames don't collide
		const replaced = new Map<NleMarker, NonNullable<ReturnType<typeof byId.get>>>();
		for (const marker of markers) {
			const existing = marker.nleId ? byId.get(marker.nleId) : undefined;
			if (!existing || [...replaced.values()].includes(existing)) continue;
			if (await timeline.DeleteMarkerAtFrame(existing.frame)) replaced.set(marker, existing);
		}

		const results: SetMarkerResult[] = [];
		for (const [i, marker] of markers.entries()) {
			const frame = marker.frame - startFrame;
			const existing = replaced.get(marker);
			// Typical when the export starts at another timecode than the timeline (e.g. an upload
			// from the browser starting at 00:00:00:00, the timeline at 01:00:00:00)
			if (frame < 0) {
				if (existing) await addMarker(timeline, existing.frame, existing.info);
				results.push({
					nleId: existing ? marker.nleId : null,
					error:
						`it's before the start of the Resolve timeline (frame ${startFrame}). ` +
						"Do the export and the timeline start at the same timecode?",
				});
				continue;
			}
			const placeholderName = marker.title ? undefined : `M${i + 1}`;
			const written = await addNear(timeline, frame, (at) => {
				const placement = { pinnedFrame: at === frame ? undefined : marker.frame, placeholderName };
				const { nleId, customData } = existing
					? replacedMarkerData(
							timelineId,
							marker.nleId!,
							at,
							existing.customData,
							marker.customData,
							placement,
						)
					: newMarkerData(timelineId, at, marker.customData, placement, (id) => takenIds.has(id));
				return {
					nleId,
					info: {
						color: marker.color as MarkerColor,
						name: marker.title || placeholderName!,
						note: marker.description,
						duration: toResolveDuration(marker.duration, existing?.info.duration),
						customData: customData ?? "",
					},
				};
			});
			if (written) {
				takenIds.add(written);
				results.push({ nleId: written });
				continue;
			}
			// Put back the marker this one should have replaced
			if (existing) await addMarker(timeline, existing.frame, existing.info);
			results.push({
				nleId: existing ? marker.nleId : null,
				error: `Resolve couldn't place it at frame ${marker.frame} or the ${MAX_FRAME_SHIFT} frames after it`,
			});
		}
		return results;
	},
	removeMarkers: async (nleIds) => {
		const timeline = await getCurrentTimeline();
		const [timelineId, current] = await Promise.all([
			timeline.GetUniqueId(),
			listMarkers(timeline, { probe: false }),
		]);
		const byId = readMarkerIds(
			timelineId,
			current.map(({ frame, info }) => ({ frame, customData: info.customData || null })),
		);
		const failed: number[] = [];
		for (const nleId of nleIds) {
			const marker = byId.get(nleId);
			if (marker && !(await timeline.DeleteMarkerAtFrame(marker.frame))) failed.push(marker.frame);
		}
		if (failed.length > 0) {
			throw new Error(`Resolve couldn't delete the markers at frame ${failed.join(", ")}`);
		}
	},
	clearMarkers: async () => {
		await (await getCurrentTimeline()).DeleteMarkersByColor("All");
	},
	// Resolve moves its playhead by timecode; bridge frames are absolute like the timecode
	seekTo: async (frame) => {
		const timeline = await getCurrentTimeline();
		const rate = await timelineFrameRate(timeline);
		if (!(await timeline.SetCurrentTimecode(formatTimecode(frame, rate)))) {
			throw new Error("Resolve couldn't move its playhead there");
		}
	},
	getPlayhead,
	getRenderPresets: async () => {
		const project = await getCurrentProject();
		if (!project) return [];

		return await project.GetRenderPresetList();
	},
	getRenderRange,
	renderPreview: (onProgress, range) =>
		renderPreview(os.tmpdir(), `postpin-preview-${Date.now()}`, onProgress, range),
	renderToDisk,
	buildTimelineSnapshot,
};

const ICON_PATH = path.join(__dirname, "icon.png");

function openWindow() {
	const win = createWindow({
		title: "PostPin for DaVinci Resolve",
		iconPath: ICON_PATH,
		preloadPath: path.join(__dirname, "preload.js"),
		devServerUrl: DEV_SERVER_URL,
		url: path.join(__dirname, "ui/index.html"),
		theme: "dark",
	});

	exposeHostBridge(win, {
		clientId: CLIENT_ID,
		defaultServerUrl: DEFAULT_SERVER_URL,
		ffmpegDir: path.join(__dirname, "bin"),
	});
	exposeNleBridge(win, resolveBridge);

	win.on("close", () => {
		cleanup();
		app.quit();
	});
}

app.whenReady().then(() => {
	// Resolve runs the plugin in its own Electron process, which shows up in the dock with
	// Electron's icon. Only this process is affected, Resolve keeps its own icon.
	if (process.platform === "darwin") app.dock?.setIcon(ICON_PATH);
	openWindow();
});

app.on("window-all-closed", () => {
	if (process.platform !== "darwin") {
		cleanup();
		app.quit();
	}
});

app.on("activate", () => {
	if (BrowserWindow.getAllWindows().length === 0) openWindow();
});
