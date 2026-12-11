// postpin-worker --diagnose (in Docker: `docker run … postpin-worker diagnose`): what the worker
// finds on this machine, and a real proxy encode with every encoder that works, without a server.
// For setting up a machine with a GPU, where the worker would otherwise just fall back to x264.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import * as os from "node:os";
import path from "node:path";
import { Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { PROXY_RENDITIONS, selectRenditions, type H264Encoder } from "@postpin-io/shared/media/hls";
import type { WorkerDiagnostics } from "@postpin-io/shared/processing";
import { encodeHls } from "../lib/hls.ts";

const SECONDS = 10;

/** A 4K clip with a moving box, so every rendition gets encoded */
function makeClip(ffmpegPath: string, file: string) {
	const result = spawnSync(
		ffmpegPath,
		[
			"-hide_banner",
			"-nostdin",
			"-y",
			"-filter_complex",
			`color=c=gray:s=3840x2160:r=25:d=${SECONDS}[bg];color=c=red:s=480x480:r=25:d=${SECONDS}[box];` +
				`[bg][box]overlay=x='t*300':y='t*150',format=yuv420p[v]`,
			"-map",
			"[v]",
			"-c:v",
			"libx264",
			"-preset",
			"ultrafast",
			file,
		],
		{ encoding: "utf8" },
	);
	if (result.status !== 0)
		throw new Error(`Cannot make the test clip: ${result.stderr.slice(-500)}`);
}

export async function diagnose(
	ffmpegPath: string,
	encoders: H264Encoder[],
	d: WorkerDiagnostics,
): Promise<boolean> {
	const line = (label: string, value: string) => console.log(`${label.padEnd(18)}${value}`);
	line("Runs as", d.runtime);
	line("System", `${d.os} (${d.arch})`);
	line("CPU", `${d.cpu}, ${d.cores} cores, ${Math.round(d.memory / 1024 ** 3)} GB memory`);
	line("ffmpeg", d.ffmpeg);
	line("Graphics", d.gpus.join(", ") || "none found");
	for (const a of d.hardware) {
		const where = a.device ? ` on ${a.device}` : "";
		line(a.works ? "  works" : "  fails", `${a.encoder}${where}${a.error ? `: ${a.error}` : ""}`);
	}
	line("Encodes with", encoders.join(", "));
	console.log(`\nProxy encode of a ${SECONDS} s 4K clip into every rendition:`);

	const dir = mkdtempSync(path.join(os.tmpdir(), "postpin-diagnose-"));
	let allWorked = true;
	try {
		const input = path.join(dir, "clip.mp4");
		makeClip(ffmpegPath, input);
		const renditions = selectRenditions({ width: 3840, height: 2160 }, PROXY_RENDITIONS);
		for (const encoder of encoders) {
			const started = Date.now();
			try {
				const results = await encodeHls(
					{ input, renditions, hasAudio: false, encoder },
					(_, body) => pipeline(body, new Writable({ write: (_c, _e, done) => done() })),
				);
				const seconds = (Date.now() - started) / 1000;
				const sizes = results.map(
					(r, i) => `${renditions[i]!.height}p ${Math.round(r.bytes / 1024)} KB`,
				);
				line(
					`  ${encoder}`,
					`ok in ${seconds.toFixed(1)} s (${(SECONDS / seconds).toFixed(1)}x realtime): ${sizes.join(", ")}`,
				);
			} catch (err) {
				allWorked = false;
				line(`  ${encoder}`, `FAILED: ${(err as Error).message.slice(0, 500)}`);
			}
		}
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
	return allWorked;
}
