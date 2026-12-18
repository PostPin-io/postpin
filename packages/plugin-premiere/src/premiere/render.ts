import type { Project, Sequence, TickTime } from "@adobe/premierepro";
import type { FrameRange, RenderProgress, RenderRangeInfo } from "@postpin-io/plugin-core/bridge";
import { outputFolder } from "@postpin-io/plugin-uxp/output";
import { settingsStore } from "@postpin-io/plugin-uxp/settings";
import { sep, uxp } from "@postpin-io/plugin-uxp/host";
import { ppro } from "../host";
import { transact } from "./markers";
import { getTiming, toFrame, toTickTime, type Timing } from "./time";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function presetPath() {
	const folder = await uxp.storage.localFileSystem.getPluginFolder();
	return `${folder.nativePath.replace(/[\\/]$/, "")}${sep}presets${sep}postpin-preview.epr`;
}

// Encoder events only fire for Media Encoder jobs, and their jobID isn't unique,
// so there is one job at a time and the listeners forward to it
interface Job {
	onQueued(): void;
	onProgress(fraction: number): void;
	onDone(error?: Error): void;
}
let job: Job | null = null;
let listening = false;

function listen(encoder: ReturnType<typeof ppro.EncoderManager.getManager>) {
	if (listening) return;
	listening = true;
	const on = (event: string, handler: (e: any) => void) =>
		ppro.EventManager.addEventListener(encoder, event, handler);
	const E = ppro.EncoderManager;
	on(E.EVENT_RENDER_QUEUE, () => job?.onQueued());
	on(E.EVENT_RENDER_PROGRESS, (e) => job?.onProgress(e?.progressAmount ?? 0));
	on(E.EVENT_RENDER_COMPLETE, () => job?.onDone());
	on(E.EVENT_RENDER_ERROR, (e) =>
		job?.onDone(new Error(`Media Encoder failed (error ${e?.inErrorNumber ?? "unknown"})`)),
	);
	on(E.EVENT_RENDER_CANCEL, () =>
		job?.onDone(new Error("Rendering was canceled in Media Encoder")),
	);
}

async function renderWithMediaEncoder(
	sequence: Sequence,
	outPath: string,
	preset: string,
	exportFull: boolean,
	onProgress: (progress: RenderProgress) => void,
	// Media Encoder has the job: the sequence may change again
	onQueued: () => Promise<void>,
) {
	const encoder = ppro.EncoderManager.getManager();
	listen(encoder);
	await encoder.launchEncoder();

	const start = Date.now();
	let markQueued = () => {};
	const queued = new Promise<void>((resolve) => (markQueued = resolve));
	const finished = new Promise<void>((resolve, reject) => {
		job = {
			onQueued: markQueued,
			onProgress: (fraction) => {
				const elapsed = Date.now() - start;
				onProgress({
					percent: fraction * 100,
					estimatedTimeRemainingMs: fraction > 0 ? (elapsed * (1 - fraction)) / fraction : 0,
				});
			},
			onDone: (error) => (error ? reject(error) : resolve()),
		};
	});
	// rejects before it's awaited when queueing fails
	finished.catch(() => {});

	try {
		const ok = await encoder.exportSequence(
			sequence,
			ppro.Constants.ExportType.QUEUE_TO_AME,
			outPath,
			preset,
			exportFull,
		);
		if (!ok) throw new Error("Premiere Pro couldn't queue the export in Media Encoder");
		await Promise.race([queued, sleep(30_000)]);
		await onQueued();
		// Media Encoder ignores startBatchEncode right after the job arrives
		await sleep(1000);
		if (!(await encoder.startBatchEncode()))
			throw new Error("Media Encoder didn't start the queue");
		await finished;
	} finally {
		job = null;
	}
}

/**
 * The sequence's length and In/Out points. Without In and Out points Premiere reports the whole
 * sequence, which renders the same, so that counts as none. Out is where the last frame ends.
 */
export async function getRenderRange(sequence: Sequence, timing: Timing): Promise<RenderRangeInfo> {
	const [end, inPoint, outPoint] = await Promise.all([
		sequence.getEndTime(),
		sequence.getInPoint(),
		sequence.getOutPoint(),
	]);
	const timeline = { start: timing.startFrame, end: toFrame(end, timing) };
	const start = Math.max(toFrame(inPoint, timing), timeline.start);
	const stop = Math.min(toFrame(outPoint, timing), timeline.end);
	const set = stop > start && (start > timeline.start || stop < timeline.end);
	return { frameRate: timing.frameRate, timeline, inOut: set ? { start, end: stop } : null };
}

/**
 * Sets the sequence's In and Out points to the range (Premiere exports a part only between them)
 * and returns a function that puts the user's back
 */
async function markRange(project: Project, sequence: Sequence, range: FrameRange) {
	const timing = await getTiming(sequence);
	const [previousIn, previousOut] = await Promise.all([
		sequence.getInPoint(),
		sequence.getOutPoint(),
	]);
	const setInOut = (inPoint: TickTime, outPoint: TickTime, undoName: string) =>
		transact(project, undoName, (add) => {
			add(sequence.createSetInPointAction(inPoint));
			add(sequence.createSetOutPointAction(outPoint));
		});
	setInOut(toTickTime(range.start, timing), toTickTime(range.end, timing), "PostPin: Render range");
	let restored = false;
	return async () => {
		if (restored) return;
		restored = true;
		setInOut(previousIn, previousOut, "PostPin: Restore In/Out");
	};
}

let rendering = false;

export async function renderPreview(
	project: Project,
	sequence: Sequence,
	onProgress: (progress: RenderProgress) => void,
	range?: FrameRange,
): Promise<string> {
	if (rendering) throw new Error("Premiere Pro is already rendering");
	rendering = true;
	let restore = async () => {};
	try {
		if (range) restore = await markRange(project, sequence, range);
		const encoder = ppro.EncoderManager.getManager();
		const { useMediaEncoder } = await settingsStore.read();
		const outPath = `${await outputFolder()}${sep}postpin-preview-${Date.now()}.mp4`;
		const preset = await presetPath();

		onProgress({ percent: 0, estimatedTimeRemainingMs: 0 });
		// between the In and Out points, which markRange set
		const exportFull = !range;
		if (useMediaEncoder && encoder.isAMEInstalled) {
			await renderWithMediaEncoder(sequence, outPath, preset, exportFull, onProgress, restore);
		} else {
			// no progress events: the promise resolves when the file is done
			const ok = await encoder.exportSequence(
				sequence,
				ppro.Constants.ExportType.IMMEDIATELY,
				outPath,
				preset,
				exportFull,
			);
			if (!ok) throw new Error("Premiere Pro couldn't export the sequence");
		}
		onProgress({ percent: 100, estimatedTimeRemainingMs: 0 });
		return outPath;
	} finally {
		rendering = false;
		await restore();
	}
}
