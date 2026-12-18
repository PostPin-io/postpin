import type { Project, Sequence, TickTime } from "@adobe/premierepro";
import type {
	DiskRenderOptions,
	FrameRange,
	NleBridge,
	RenderProgress,
	RenderRangeInfo,
} from "@postpin-io/plugin-core/bridge";
import { outputFolder } from "@postpin-io/plugin-uxp/output";
import { settingsStore } from "@postpin-io/plugin-uxp/settings";
import { fs, sep, uxp } from "@postpin-io/plugin-uxp/host";
import { ppro } from "../host";
import { getActive } from "./active";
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

async function diskOutput(sequence: Sequence, { preset, targetDir, filename }: DiskRenderOptions) {
	if (!/\.epr$/i.test(preset)) throw new Error("Choose an Adobe export preset (.epr).");
	if (!targetDir) throw new Error("Choose a folder for the disk render.");
	if (/[\\/:*?"<>|]/.test(filename)) throw new Error("Invalid file name for the disk render.");

	// Premiere determines the extension from the preset, e.g. mov, mp4 or mxf.
	let extension: string;
	try {
		await fs.lstat(preset);
		extension = (await ppro.EncoderManager.getExportFileExtension(sequence, preset)).replace(
			/^\./,
			"",
		);
	} catch {
		throw new Error("Premiere Pro couldn't read the preset. Choose the .epr file again.");
	}
	if (!/^[a-z0-9]+$/i.test(extension)) {
		throw new Error("Premiere Pro couldn't determine the file extension for this preset.");
	}
	const name = filename.trim() || sequence.name.replace(/[\\/:*?"<>|]/g, "_").trim() || "Sequence";
	const suffix = `.${extension}`;
	const base = name.toLowerCase().endsWith(suffix.toLowerCase())
		? name.slice(0, -suffix.length)
		: name;
	// Never ask the encoder to overwrite an existing master on the next upload.
	const entries: string[] = await fs.readdir(targetDir);
	const taken = new Set(entries.map((entry) => entry.toLowerCase()));
	let file = base + suffix;
	for (let n = 2; taken.has(file.toLowerCase()); n++) file = `${base} (${n})${suffix}`;
	return { preset, outPath: `${targetDir.replace(/[\\/]$/, "")}${sep}${file}` };
}

async function renderSource() {
	const { project, sequence } = await getActive();
	const { useMediaEncoder } = await settingsStore.read();
	return { project, sequence, useMediaEncoder };
}

type Source = Awaited<ReturnType<typeof renderSource>>;

export function createRenderer(): Pick<NleBridge, "renderPreview" | "renderToDisk"> {
	// The user can switch sequences in Premiere while Media Encoder renders the review.
	// Keep the source of the successful preview for its follow-up render.
	let preview: Source | undefined;
	return {
		renderPreview: async (onProgress, range) => {
			preview = undefined;
			const source = await renderSource();
			const path = await render(source, onProgress, range);
			preview = source;
			return path;
		},
		renderToDisk: async (options, onProgress) => {
			const source = preview ?? (await renderSource());
			preview = undefined;
			return render(source, onProgress, options.range, options);
		},
	};
}

let rendering = false;

async function render(
	{ project, sequence, useMediaEncoder }: Source,
	onProgress: (progress: RenderProgress) => void,
	range?: FrameRange,
	disk?: DiskRenderOptions,
): Promise<string> {
	if (rendering) throw new Error("Premiere Pro is already rendering");
	rendering = true;
	let restore = async () => {};
	try {
		const { outPath, preset } = disk
			? await diskOutput(sequence, disk)
			: {
					outPath: `${await outputFolder()}${sep}postpin-preview-${Date.now()}.mp4`,
					preset: await presetPath(),
				};
		if (range) restore = await markRange(project, sequence, range);
		const encoder = ppro.EncoderManager.getManager();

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
		if (disk && !(await fs.lstat(outPath).catch(() => null))?.size) {
			throw new Error(`Premiere Pro didn't write the disk render to ${outPath}`);
		}
		onProgress({ percent: 100, estimatedTimeRemainingMs: 0 });
		return outPath;
	} finally {
		rendering = false;
		await restore();
	}
}
