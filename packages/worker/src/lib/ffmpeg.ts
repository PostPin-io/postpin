import * as childProcess from "node:child_process";
import * as v from "valibot";
import { probedTimecode as sharedProbedTimecode } from "@postpin-io/shared/media/probe";
import type { Readable } from "node:stream";

const num = v.pipe(v.string(), v.toNumber());
const fraction = v.pipe(
	v.string(),
	v.transform((s) => {
		const [n, d] = s.split("/").map(Number);
		return d ? n! / d : 0;
	}),
);

const base = v.object({
	index: v.number(),
	codec_name: v.optional(v.string()),
	duration: v.optional(num),
	bit_rate: v.optional(num),
	tags: v.optional(v.record(v.string(), v.string())),
});

const VideoStream = v.object({
	...base.entries,
	codec_type: v.literal("video"),
	width: v.number(),
	height: v.number(),
	pix_fmt: v.optional(v.string()),
	/** e.g. "High"; verifyProxies checks it */
	profile: v.optional(v.string()),
	/** H.264 level times ten, e.g. 42 for 4.2 */
	level: v.optional(v.number()),
	avg_frame_rate: fraction,
	r_frame_rate: v.optional(fraction),
	nb_frames: v.optional(num),
	side_data_list: v.optional(v.array(v.looseObject({ rotation: v.optional(v.number()) }))),
});

export type VideoStream = v.InferOutput<typeof VideoStream>;

/** Degrees from the stream's display matrix (phone videos), 0 without one */
export function probedRotation(stream: {
	side_data_list?: { rotation?: number }[] | undefined;
}): number {
	return stream.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? 0;
}

const AudioStream = v.object({
	...base.entries,
	codec_type: v.literal("audio"),
	sample_rate: num,
	channels: v.number(),
});

const OtherStream = v.looseObject({
	...base.entries,
	codec_type: v.picklist(["subtitle", "data", "attachment"]),
});

export const ProbeResult = v.object({
	streams: v.array(v.variant("codec_type", [VideoStream, AudioStream, OtherStream])),
	format: v.object({
		format_name: v.string(),
		duration: v.optional(num),
		size: v.optional(num),
		bit_rate: v.optional(num),
		tags: v.optional(v.record(v.string(), v.string())),
	}),
});
export type ProbeResult = v.InferOutput<typeof ProbeResult>;

/**
 * ffmpeg resolves the host on every connection and gives up when that fails, also when the DNS
 * doesn't answer for a moment. With these it connects again (after 1, 3, 7 and 15 s), also when a
 * read breaks off or S3 answers with a 5xx. Only for HTTP inputs: other protocols don't know them.
 * rw_timeout: a connection that stops answering counts as broken after 60 s; without it ffmpeg
 * would wait on it forever.
 */
const RECONNECT = [
	"-rw_timeout",
	"60000000",
	"-reconnect",
	"1",
	"-reconnect_on_network_error",
	"1",
	"-reconnect_on_http_error",
	"5xx",
	"-reconnect_delay_max",
	"30",
];
const isUrl = (input: string | undefined) => !!input && /^https?:\/\//.test(input);

export interface FfmpegConfig {
	ffmpeg: string;
	ffprobe: string;
	/**
	 * Options before every https input, e.g. `-tls_verify 1 -ca_file …`: remote workers check the
	 * storage's certificate. The server's own worker reads its storage as before.
	 */
	tlsArgs: string[];
	/**
	 * Prints ffmpeg's output. The headless worker leaves it off: a failure's message carries the
	 * last lines anyway
	 */
	logOutput: boolean;
	/** The render node h264_vaapi encodes on, found by detectEncoders() */
	vaapiDevice?: string;
}

/** The binaries on the PATH; remote workers point this at the ones they ship */
const config: FfmpegConfig = {
	ffmpeg: "ffmpeg",
	ffprobe: "ffprobe",
	tlsArgs: [],
	logOutput: true,
};

/** Keeps the last lines of ffmpeg's output, without the progress lines, for error messages */
function outputTail(lines = 3) {
	let text = "";
	return {
		add(chunk: string) {
			text = (text + chunk).slice(-4000);
		},
		toString() {
			const kept = text
				.split(/[\r\n]+/)
				.map((line) => line.trim())
				.filter((line) => line && !/^(frame|size)=/.test(line));
			return kept.slice(-lines).join(" / ");
		},
	};
}

const failure = (what: string, code: number | null, tail: ReturnType<typeof outputTail>) => {
	const last = tail.toString();
	return new Error(`${what} exited with code ${code}${last ? `: ${last}` : ""}`);
};

export function configureFfmpeg(next: Partial<FfmpegConfig>) {
	Object.assign(config, next);
}

/** The render node h264_vaapi encodes on, see configureFfmpeg() */
export function vaapiDevice() {
	return config.vaapiDevice;
}

/** Options before an input: reconnecting for URLs, the TLS options for https */
function inputArgs(input: string | undefined) {
	if (!isUrl(input)) return [];
	return input!.startsWith("https:") ? [...RECONNECT, ...config.tlsArgs] : RECONNECT;
}

/** `args` with the reconnect (and TLS) options before every `-i` that reads a URL */
export function withReconnect(args: string[]): string[] {
	return args.flatMap((arg, i) => (arg === "-i" ? [...inputArgs(args[i + 1]), arg] : arg));
}

export async function ffprobe(pathOrUrl: string): Promise<ProbeResult> {
	return new Promise((resolve, reject) => {
		const ffprobeProcess = childProcess.spawn(config.ffprobe, [
			"-v",
			"error",
			...inputArgs(pathOrUrl),
			"-show_format",
			"-show_streams",
			"-of",
			"json",
			pathOrUrl,
		]);
		ffprobeProcess.on("error", (err) =>
			reject(new Error(`ffprobe could not be started: ${err.message}`)),
		);

		let output = "";
		ffprobeProcess.stdout.on("data", (data) => {
			output += data.toString();
		});

		const tail = outputTail();
		ffprobeProcess.stderr.on("data", (data) => {
			tail.add(String(data));
			if (config.logOutput) console.error(`ffprobe error: ${data}`);
		});

		ffprobeProcess.on("close", (code) => {
			if (code === 0) {
				try {
					const parsedOutput: unknown = JSON.parse(output);
					const validatedOutput = v.parse(ProbeResult, parsedOutput);
					resolve(validatedOutput);
				} catch (error) {
					reject(new Error(`Failed to parse ffprobe output: ${error}`));
				}
			} else {
				reject(failure("ffprobe", code, tail));
			}
		});
	});
}

function parseTimestamp(timestamp: string) {
	const [hours = 0, minutes = 0, seconds = 0] = timestamp.split(":").map(Number);
	return hours * 3600 + minutes * 60 + seconds;
}

export function ffmpeg(args: string[], onProgress?: (fraction: number) => void, outputs = 0) {
	// data goes to stdout, progress goes to stderr
	const proc = childProcess.spawn(config.ffmpeg, withReconnect(args), {
		stdio: ["ignore", "pipe", "pipe", ...Array<"pipe">(outputs).fill("pipe")],
	});

	let duration = 0;
	const tail = outputTail();
	proc.stderr!.on("data", (data: Buffer) => {
		const text = data.toString();
		tail.add(text);
		if (config.logOutput) console.log(text);
		const durationMatch = text.match(/Duration: (\d+:\d+:[\d.]+)/);
		if (durationMatch) duration = parseTimestamp(durationMatch[1]!);
		const timeMatch = text.match(/time=(\d+:\d+:[\d.]+)/);
		if (timeMatch && duration > 0) {
			onProgress?.(Math.min(parseTimestamp(timeMatch[1]!) / duration, 1));
		}
	});

	const done = new Promise<void>((resolve, reject) => {
		proc.on("error", reject);
		proc.on("close", (code) => (code === 0 ? resolve() : reject(failure("ffmpeg", code, tail))));
	});

	return { stdout: proc.stdout as Readable, outputs: proc.stdio.slice(3) as Readable[], done };
}

/**
 * Start timecode of a probed file: QuickTime keeps it in a tmcd data stream, MXF and MP4 in the
 * format or video stream tags. null if the file has none.
 */
export function probedTimecode(probe: ProbeResult): string | null {
	return sharedProbedTimecode(probe as Parameters<typeof sharedProbedTimecode>[0]);
}
