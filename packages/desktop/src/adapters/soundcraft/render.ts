// The preview: SoundCraft bounces the mix over the video clip's range, the bundled ffmpeg puts it
// together with that part of the movie. SoundCraft bounces audio only.

import type { RenderProgress } from "@postpin-io/plugin-core/bridge";
import { findFfmpeg } from "@postpin-io/plugin-electron/main";
import { PROGRESS_ARGS, progressReader } from "@postpin-io/shared/media/probe";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { bundledFfmpegDir } from "../../electron/ffmpeg";
import { execute, SoundCraftError } from "./control";
import { previewArgs, previewSeconds, type PreviewRange, type Timing } from "./convert";

// The bounce is offline and quick next to the encode
const BOUNCE_SHARE = 10;

function runFfmpeg(bin: string, args: string[], onStdout: (chunk: string) => void) {
	return new Promise<void>((resolve, reject) => {
		const child = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
		let stderr = "";
		child.stdout.setEncoding("utf8").on("data", onStdout);
		child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
		child.on("error", reject);
		child.on("close", (code) => {
			if (code === 0) resolve();
			else
				reject(new SoundCraftError(`Encoding the preview failed: ${stderr.trim().split("\n")[0]}`));
		});
	});
}

let rendering = false;

export async function renderPreview(
	range: PreviewRange,
	timing: Timing,
	onProgress: (progress: RenderProgress) => void,
): Promise<string> {
	if (rendering) throw new SoundCraftError("SoundCraft is already rendering");
	const { video } = range;
	if (!video) {
		throw new SoundCraftError(
			"The SoundCraft session has no video. Import the picture (File > Import > Video), then upload.",
		);
	}
	rendering = true;
	const name = `postpin-preview-${randomUUID()}`;
	const mix = path.join(os.tmpdir(), `${name}.wav`);
	const output = path.join(os.tmpdir(), `${name}.mp4`);
	try {
		const { ffmpeg } = findFfmpeg(bundledFfmpegDir());
		onProgress({ percent: 0, estimatedTimeRemainingMs: 0 });
		await execute("file.bounce_mix", {
			path: mix,
			format: "wav",
			bit_depth: 24,
			start: range.start,
			end: range.end,
		});
		onProgress({ percent: BOUNCE_SHARE, estimatedTimeRemainingMs: 0 });

		await runFfmpeg(
			ffmpeg,
			previewArgs({ ...range, video }, timing, mix, output, PROGRESS_ARGS),
			progressReader(previewSeconds(range, timing), (fraction) =>
				onProgress({
					percent: Math.round(BOUNCE_SHARE + fraction * (100 - BOUNCE_SHARE)),
					estimatedTimeRemainingMs: 0,
				}),
			),
		);
		onProgress({ percent: 100, estimatedTimeRemainingMs: 0 });
		return output;
	} catch (err) {
		await rm(output, { force: true });
		throw err;
	} finally {
		await rm(mix, { force: true });
		rendering = false;
	}
}
