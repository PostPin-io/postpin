// postpin-worker --diagnose (in Docker: `docker run … postpin-worker diagnose`): what the worker
// finds on this machine, and a real proxy encode with every encoder that works, without a server.
// For setting up a machine with a GPU, where the worker would otherwise just fall back to x264.
import { spawnSync } from "node:child_process";
import { createWriteStream, mkdtempSync, rmSync } from "node:fs";
import * as os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import {
	h264Level,
	PROXY_RENDITIONS,
	selectRenditions,
	type H264Encoder,
	type Rendition,
} from "@postpin-io/shared/media/hls";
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

interface ProbedVideo {
	codec_name?: string;
	profile?: string;
	level?: number;
	pix_fmt?: string;
	width?: number;
	height?: number;
	has_b_frames?: number;
}

/**
 * What a proxy breaks of the rules the server checks (verifyProxies) and the player relies on:
 * H.264 High at the rendition's level, yuv420p, inside its box, no B-frames, a keyframe exactly
 * every 2 s. Empty when it checks out.
 */
export function proxyProblems(
	video: ProbedVideo | undefined,
	keyframes: number[],
	rendition: Rendition,
	seconds: number,
): string[] {
	if (!video) return ["no video stream"];
	const problems: string[] = [];
	const level = Math.round(Number(h264Level(rendition)) * 10);
	if (video.codec_name !== "h264") problems.push(`codec ${video.codec_name}`);
	if (video.profile !== "High") problems.push(`profile ${video.profile}`);
	if (video.level !== level) problems.push(`level ${video.level}, expected ${level}`);
	if (video.pix_fmt !== "yuv420p") problems.push(`pixel format ${video.pix_fmt}`);
	if ((video.width ?? 0) > rendition.width || (video.height ?? 0) > rendition.height) {
		problems.push(`${video.width}x${video.height} is larger than its box`);
	}
	if (video.has_b_frames) problems.push("has B-frames");
	const expected = Array.from({ length: Math.ceil(seconds / 2) }, (_, i) => i * 2);
	const onTime =
		keyframes.length === expected.length &&
		keyframes.every((t, i) => Math.abs(t - expected[i]!) < 0.05);
	if (!onTime) problems.push(`keyframes at ${keyframes.map((t) => t.toFixed(2)).join(", ")} s`);
	return problems;
}

function probeProxy(ffprobePath: string, file: string) {
	const streams = spawnSync(
		ffprobePath,
		["-v", "error", "-select_streams", "v:0", "-show_streams", "-of", "json", file],
		{ encoding: "utf8" },
	);
	const keyframes = spawnSync(
		ffprobePath,
		["-v", "error", "-select_streams", "v:0", "-skip_frame", "nokey"].concat([
			"-show_entries",
			"frame=pts_time",
			"-of",
			"csv=p=0",
			file,
		]),
		{ encoding: "utf8" },
	);
	const video = (JSON.parse(streams.stdout || "{}") as { streams?: ProbedVideo[] }).streams?.[0];
	const times = keyframes.stdout
		.split("\n")
		.map((t) => t.replace(/,$/, "").trim())
		.filter(Boolean)
		.map(Number);
	return { video, keyframes: times };
}

export async function diagnose(
	ffmpegPath: string,
	ffprobePath: string,
	encoders: H264Encoder[],
	d: WorkerDiagnostics,
): Promise<boolean> {
	const line = (label: string, value: string) => console.log(`${label.padEnd(22)}${value}`);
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
			const file = (i: number) => path.join(dir, `${encoder}-${i}.mp4`);
			try {
				await encodeHls({ input, renditions, hasAudio: false, encoder }, (i, body) =>
					pipeline(body, createWriteStream(file(i))),
				);
				const seconds = (Date.now() - started) / 1000;
				const problems = renditions.flatMap((rendition, i) => {
					const { video, keyframes } = probeProxy(ffprobePath, file(i));
					return proxyProblems(video, keyframes, rendition, SECONDS).map(
						(p) => `${rendition.height}p ${p}`,
					);
				});
				const speed = `in ${seconds.toFixed(1)} s (${(SECONDS / seconds).toFixed(1)}x realtime)`;
				if (problems.length > 0) {
					allWorked = false;
					line(`  ${encoder}`, `proxies don't check out ${speed}: ${problems.join("; ")}`);
				} else {
					line(`  ${encoder}`, `ok ${speed}, proxies check out`);
				}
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
