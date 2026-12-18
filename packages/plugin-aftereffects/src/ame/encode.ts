// The Media Encoder 27 UXP API, available inside AME only. AE's queueInAME accepts
// a start flag but no preset. AME can instead render a saved comp by its Dynamic Link ID.
// https://developer.adobe.com/media-encoder/uxp/media-encoder-api/render-queue/
import { fs, sep } from "@postpin-io/plugin-uxp/host";

export interface Request {
	project: string;
	compId: string;
	preset: string;
	targetDir: string;
	filename: string;
	span?: { start: number; duration: number };
}

interface Options {
	setCustomInAndOutPoints(start: unknown, end: unknown): void;
	setWorkAreaType(type: number): void;
	setOverwriteOutputFile(overwrite: boolean): void;
}

interface Job {
	STATUS_DONE: number;
	STATUS_DONE_WARNING: number;
	getStatus(): number;
	isInFinalState(): boolean;
	getEncodeProgress(): number;
	getErrorText(): string;
	getOutputFilePath(): string;
	getOutputFilesAfterExport(): string[];
}

export interface MediaEncoder {
	TickTime: { createWithSeconds(seconds: number): unknown };
	RenderOptions: { new (): Options; WORKAREATYPE_ENTIRE_SEQUENCE: number };
	RenderQueue: {
		renderProjectItem(
			project: string,
			id: string,
			preset: string,
			path: string,
			options: Options,
		): Promise<{ jobId: string; result: number; message: string }>;
		getJob(jobId: string): Job | null;
	};
}

export async function encode(
	app: MediaEncoder,
	request: Request,
	progress: (percent: number) => void,
) {
	const { project, compId, preset, targetDir, filename, span } = request;
	if (
		!/\.aepx?$/i.test(project) ||
		!compId ||
		!/\.epr$/i.test(preset) ||
		!targetDir ||
		!/^.+\.[a-z0-9]+$/i.test(filename) ||
		/[\\/:*?"<>|]/.test(filename)
	) {
		throw new Error("Check the project, preset and output file name.");
	}
	const options = new app.RenderOptions();
	options.setOverwriteOutputFile(false);
	if (span) {
		if (
			!Number.isFinite(span.start) ||
			span.start < 0 ||
			!Number.isFinite(span.duration) ||
			span.duration <= 0
		)
			throw new Error("Invalid composition range.");
		options.setCustomInAndOutPoints(
			app.TickTime.createWithSeconds(span.start),
			app.TickTime.createWithSeconds(span.start + span.duration),
		);
	} else {
		options.setWorkAreaType(app.RenderOptions.WORKAREATYPE_ENTIRE_SEQUENCE);
	}

	const path = `${targetDir.replace(/[\\/]$/, "")}${sep}${filename}`;
	const queue = app.RenderQueue;
	const result = await queue.renderProjectItem(project, compId, preset, path, options);
	if (result.result !== 0 || !result.jobId)
		throw new Error(result.message || "Media Encoder couldn't queue the composition.");
	// Only follow our own job. Other jobs can finish or fail in the same queue.
	for (;;) {
		const job = queue.getJob(result.jobId);
		if (!job) throw new Error("The render was removed from Media Encoder.");
		if (job.isInFinalState()) {
			const status = job.getStatus();
			if (status !== job.STATUS_DONE && status !== job.STATUS_DONE_WARNING) {
				throw new Error(job.getErrorText() || "Media Encoder stopped the render.");
			}
			const output = job.getOutputFilesAfterExport()[0] || job.getOutputFilePath();
			if (!output || !(await fs.lstat(output))?.size)
				throw new Error("Media Encoder didn't write the disk render.");
			return output;
		}
		progress(job.getEncodeProgress());
		await new Promise((resolve) => setTimeout(resolve, 750));
	}
}
