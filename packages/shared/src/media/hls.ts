import * as v from "valibot";
import { hlsInfo, type HlsInfo } from "../types/HlsIndex.ts";
import type { TranscodeMessage } from "../queue/messages.ts";

/**
 * Review proxies: the worker and the NLE plugins both encode them with `hlsArgs()`, so the server
 * accepts proxies from either. No Node imports here, plugin-core runs this in the browser and UXP.
 */

export interface Rendition {
	/** the box the video is fitted into, keeping its aspect ratio */
	width: number;
	height: number;
	/** video bits per second */
	bitRate: number;
}

const KBits = 1000;

/** Largest first. selectRenditions() drops those larger than the source, so 2160p is 4K-only. */
export const PROXY_RENDITIONS: readonly Rendition[] = [
	{ width: 3840, height: 2160, bitRate: 20_000 * KBits },
	{ width: 1920, height: 1080, bitRate: 8000 * KBits },
	{ width: 1280, height: 720, bitRate: 3500 * KBits },
	{ width: 854, height: 480, bitRate: 1200 * KBits },
];

export const PROXY_AUDIO = { codec: "aac", bitRate: 128_000 } as const;
export const PROXY_VIDEO_CODEC = "h264";

/**
 * H.264 level of a rendition: 4.2 covers up to 1080p60, larger boxes need 5.2 (up to 2160p60).
 * Fixed per box rather than per source, so the codecs string is known before encoding. By area,
 * so a portrait box (1080x1920) gets the same level as its landscape one.
 */
export function h264Level({ width, height }: { width: number; height: number }) {
	return width * height > 1920 * 1088 ? "5.2" : "4.2";
}

// Fixed by the encoder settings in hlsArgs(): H.264 High (avc1.64), AAC-LC
export const AUDIO_CODECS = "mp4a.40.2";

/** RFC 6381 codec of a rendition's video, e.g. avc1.64002a for High@4.2 */
export function videoCodecs(rendition: { width: number; height: number }) {
	const level = Math.round(Number(h264Level(rendition)) * 10);
	return `avc1.6400${level.toString(16).padStart(2, "0")}`;
}

/** RFC 6381 codecs of a proxy, for the master playlist */
export function proxyCodecs(hasAudio: boolean, rendition: { width: number; height: number }) {
	const video = videoCodecs(rendition);
	return hasAudio ? `${video},${AUDIO_CODECS}` : video;
}

/**
 * The worker's transcode job for every proxy rendition; it skips those larger than the original.
 * Queued by the server, or by verifyProxies when a plugin's proxies don't check out.
 */
export function proxyTranscodeMessage(mediaId: string): TranscodeMessage {
	return {
		mediaId,
		audio: { ...PROXY_AUDIO },
		renditions: PROXY_RENDITIONS.map((rendition) => ({ ...rendition, codec: PROXY_VIDEO_CODEC })),
	};
}

/** A proxy rendition, in its landscape box or turned to portrait (for vertical video) */
export function isProxyRendition(candidate: Rendition) {
	return PROXY_RENDITIONS.some(
		(r) =>
			r.bitRate === candidate.bitRate &&
			((r.width === candidate.width && r.height === candidate.height) ||
				(r.width === candidate.height && r.height === candidate.width)),
	);
}

/**
 * A landscape box turned to portrait for a portrait picture, which then fills it instead of
 * shrinking to its height: 1080x1920 gets the 1080x1920 box, not 608x1080 in 1920x1080
 */
export function orientBox<B extends { width: number; height: number }>(
	box: B,
	picture: { width: number; height: number },
): B {
	return picture.height > picture.width && box.width > box.height
		? { ...box, width: box.height, height: box.width }
		: box;
}

/** Quality name of a rendition, e.g. 1080 for 1920x1080 and 1080x1920: its short side */
export function renditionQuality({ width, height }: { width: number; height: number }) {
	return width > 0 ? Math.min(width, height) : height;
}

/**
 * Size the player shows: ffmpeg rotates by the stream's rotation, so ±90° swaps width and height
 */
export function displaySize(video: { width: number; height: number; rotation?: number | null }) {
	const quarterTurns = Math.round((video.rotation ?? 0) / 90);
	return quarterTurns % 2 === 0
		? { width: video.width, height: video.height }
		: { width: video.height, height: video.width };
}

/**
 * Width / height of the picture as the player shows it, null until the probe knows the size
 */
export function displayAspect(video: {
	width: number | null;
	height: number | null;
	rotation?: number | null;
}) {
	if (!video.width || !video.height) return null;
	const size = displaySize({ width: video.width, height: video.height, rotation: video.rotation });
	return size.width / size.height;
}

/**
 * The renditions worth encoding for a source of this display size: those that don't upscale it.
 * A source smaller than every rendition still gets the smallest one, encoded at its own size.
 * Portrait sources get the boxes turned (orientBox), unless `orient` is off: plugins from before
 * that encode them into the landscape boxes, which stay valid.
 */
export function selectRenditions<R extends Rendition = Rendition>(
	source: { width: number; height: number },
	given: readonly R[] = PROXY_RENDITIONS as readonly R[],
	{ orient = true }: { orient?: boolean } = {},
): R[] {
	const renditions = orient ? given.map((r) => orientBox(r, source)) : given;
	const fitting = renditions.filter(
		(r) => Math.min(r.width / source.width, r.height / source.height) <= 1,
	);
	if (fitting.length > 0) return fitting;
	const smallest = [...renditions].sort((a, b) => a.width * a.height - b.width * b.height)[0];
	return smallest ? [smallest] : [];
}

export interface HlsOutput {
	/** where ffmpeg writes the fragmented MP4, a path or e.g. `pipe:3` */
	media: string;
	/** where ffmpeg writes the playlist, a path */
	playlist: string;
}

export interface HlsArgsOptions {
	input: string;
	renditions: readonly Rendition[];
	/** one per rendition, same order */
	outputs: readonly HlsOutput[];
	hasAudio: boolean;
	audioBitRate?: number;
	/** global options, e.g. `["-progress", "pipe:1"]` */
	globalArgs?: readonly string[];
	/** libx264 when left out; the hardware ones are much faster at a slightly lower quality */
	encoder?: H264Encoder;
	/** the render node h264_vaapi encodes on, e.g. `/dev/dri/renderD128` */
	vaapiDevice?: string;
}

/**
 * H.264 encoders hlsArgs() knows. All of them write High profile at the rendition's level,
 * yuv420p, no B-frames and a keyframe exactly every 2s, which verifyProxies checks.
 */
export const H264_ENCODERS = [
	"libx264",
	"h264_videotoolbox",
	"h264_nvenc",
	"h264_amf",
	"h264_qsv",
	"h264_vaapi",
] as const;
export type H264Encoder = (typeof H264_ENCODERS)[number];

/**
 * The video encoder's own options; the shared ones (profile, level, rates) follow in hlsArgs().
 * Remote workers try an encoder with these when they start, so options a driver turns down count
 * as the encoder not working there.
 */
export function encoderArgs(encoder: H264Encoder): string[] {
	switch (encoder) {
		case "libx264":
			return ["-c:v", "libx264", "-preset", "faster"];
		// -g: the encoder's own keyframe interval (12 frames by default) would put more keyframes
		// between the forced ones, and seek sprites expect exactly one per segment
		case "h264_videotoolbox":
			return ["-c:v", "h264_videotoolbox", "-allow_sw", "0", "-realtime", "0", "-g", "100000"];
		case "h264_nvenc":
			return [
				"-c:v",
				"h264_nvenc",
				"-preset",
				"p4",
				"-rc",
				"vbr",
				"-g",
				"100000",
				"-forced-idr",
				"1",
				"-no-scenecut",
				"1",
			];
		// AMD on Windows. -g 0: an IDR frame only at the start, besides the forced ones
		case "h264_amf":
			return [
				"-c:v",
				"h264_amf",
				"-usage",
				"transcoding",
				"-quality",
				"balanced",
				"-rc",
				"vbr_peak",
				"-g",
				"0",
				"-forced_idr",
				"1",
			];
		// Intel on Windows. Its GOP length is 16 bits; a forced IDR frame starts a new GOP anyway
		case "h264_qsv":
			return [
				"-c:v",
				"h264_qsv",
				"-preset",
				"medium",
				"-g",
				"65535",
				"-forced_idr",
				"1",
				"-adaptive_i",
				"0",
				"-adaptive_b",
				"0",
				"-look_ahead",
				"0",
			];
		// Intel and AMD on Linux; a forced keyframe becomes an IDR frame on its own
		case "h264_vaapi":
			return ["-c:v", "h264_vaapi", "-rc_mode", "VBR", "-g", "100000"];
	}
}

/**
 * The pixel format the encoder gets: yuv420p, or NV12 (4:2:0 as well) for QSV, which takes nothing
 * else. None for VAAPI, whose frames are already uploaded to the GPU.
 */
export function encoderPixelFormat(encoder: H264Encoder): string | null {
	if (encoder === "h264_vaapi") return null;
	return encoder === "h264_qsv" ? "nv12" : "yuv420p";
}

/** -level:v for the box; QSV only takes the number times ten, e.g. 41 for 4.1 */
export function encoderLevel(encoder: H264Encoder, box: { width: number; height: number }) {
	const level = h264Level(box);
	return encoder === "h264_qsv" ? `${Math.round(Number(level) * 10)}` : level;
}

/**
 * ffmpeg arguments that encode `input` into one fragmented MP4 per rendition, which HLS plays through
 * byte ranges. ffmpeg decodes the source once and splits it. Both tracks start at exactly 0 and
 * keyframes sit every 2s, so renditions line up and frame indices map 1:1 to the source.
 */
export function hlsArgs({
	input,
	renditions,
	outputs,
	hasAudio,
	audioBitRate = PROXY_AUDIO.bitRate,
	globalArgs = [],
	encoder = "libx264",
	vaapiDevice,
}: HlsArgsOptions): string[] {
	if (renditions.length === 0) throw new Error("hlsArgs needs at least one rendition");
	const vaapi = encoder === "h264_vaapi";
	const pixelFormat = encoderPixelFormat(encoder);
	if (vaapi && !vaapiDevice) throw new Error("h264_vaapi needs a vaapiDevice");
	if (outputs.length !== renditions.length) {
		throw new Error(`hlsArgs got ${renditions.length} renditions but ${outputs.length} outputs`);
	}
	// min(): never upscale, e.g. the smallest rendition of a source smaller than it
	const scale = ({ width, height }: Rendition) =>
		`scale=w='min(${width},iw)':h='min(${height},ih)':force_original_aspect_ratio=decrease,` +
		`pad=ceil(iw/2)*2:ceil(ih/2)*2` +
		// VAAPI encodes frames in GPU memory: scaled on the CPU, then uploaded as NV12 (4:2:0 like yuv420p)
		(vaapi ? ",format=nv12,hwupload" : "");
	const graph =
		`[0:v:0]split=${renditions.length}${renditions.map((_, i) => `[s${i}]`).join("")};` +
		renditions.map((r, i) => `[s${i}]${scale(r)}[v${i}]`).join(";");

	const outputArgs = (rendition: Rendition, i: number) => [
		"-map",
		`[v${i}]`,
		"-map",
		"0:a:0?",
		// drops source timecode tracks, which the mp4 segment muxer can't write
		"-map_metadata",
		"-1",
		...encoderArgs(encoder),
		"-profile:v",
		"high",
		"-level:v",
		encoderLevel(encoder, rendition),
		...(pixelFormat ? ["-pix_fmt", pixelFormat] : []),
		// B-frames delay the first video frame by 2 frames, which the HLS muxer can't compensate
		"-bf",
		"0",
		// capped VBR: averages bitRate, peaks stay predictable for adaptive streaming
		"-b:v",
		`${rendition.bitRate}`,
		"-maxrate",
		`${Math.round(rendition.bitRate * 1.5)}`,
		"-bufsize",
		`${rendition.bitRate * 2}`,
		// a keyframe exactly every 2s and nowhere else, so segments line up across renditions
		"-force_key_frames",
		"expr:gte(t,n_forced*2)",
		"-sc_threshold",
		"0",
		...(hasAudio
			? [
					// shift audio by the AAC encoder's 1024 priming samples so audio and video both start at 0
					"-af",
					"atrim=start_sample=1024,asetpts=PTS-STARTPTS+1024/SR/TB",
					"-c:a",
					"aac",
					"-b:a",
					`${audioBitRate}`,
					"-ac",
					"2",
				]
			: []),
		"-f",
		"hls",
		"-hls_segment_type",
		"fmp4",
		"-hls_flags",
		"single_file",
		"-hls_time",
		"2",
		"-hls_playlist_type",
		"vod",
		"-hls_segment_filename",
		outputs[i]!.media,
		outputs[i]!.playlist,
	];

	return [
		...globalArgs,
		...(vaapi ? ["-init_hw_device", `vaapi=va:${vaapiDevice}`, "-filter_hw_device", "va"] : []),
		"-nostdin",
		"-i",
		input,
		"-filter_complex",
		graph,
		...renditions.flatMap(outputArgs),
	];
}

/** Reads the byte ranges out of a playlist written by ffmpeg's HLS muxer with `single_file` */
export function parseHlsPlaylist(playlist: string): HlsInfo {
	const init = playlist.match(/#EXT-X-MAP:.*BYTERANGE="(\d+)@(\d+)"/);
	const segments = [...playlist.matchAll(/#EXTINF:([\d.]+),\s*#EXT-X-BYTERANGE:(\d+)@(\d+)/g)].map(
		([, duration, length, offset]) => ({
			duration: Number(duration),
			length: Number(length),
			offset: Number(offset),
		}),
	);
	if (!init || segments.length === 0) throw new Error("ffmpeg playlist has no byte ranges");
	return v.parse(hlsInfo, { init: { length: Number(init[1]), offset: Number(init[2]) }, segments });
}

/** Throws unless the byte ranges end exactly where the media file ends */
export function checkHlsSize(hls: HlsInfo, bytes: number) {
	const last = hls.segments.at(-1);
	const end = last ? last.offset + last.length : hls.init.offset + hls.init.length;
	if (end !== bytes) {
		throw new Error(`Playlist ends at byte ${end}, but the media file has ${bytes}`);
	}
}

/** Total length of the segments in seconds */
export function hlsDuration(hls: HlsInfo) {
	return hls.segments.reduce((sum, segment) => sum + segment.duration, 0);
}
