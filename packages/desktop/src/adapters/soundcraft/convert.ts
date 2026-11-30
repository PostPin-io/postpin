// Pure conversions between SoundCraft's control channel and PostPin's types.
// SoundCraft counts in samples from the session start. Its timecode counts frames: sample s shows
// as frame (s + timecode_start) * fps / sample rate, at 29.97 too (01:00:00:00 non-drop is 108000
// frames' worth of samples). PostPin counts in those absolute frames.

import type { NleMarker } from "@postpin-io/plugin-core/bridge";
import { formatTimecode } from "@postpin-io/shared/logic/timecode";
import type {
	Clip,
	FrameRate,
	MediaItem,
	TimelineSnapshot,
	Track,
} from "@postpin-io/shared/types/TimelineSnapshot";
import path from "node:path";

/** command "session.inspect", the parts PostPin reads */
export interface InspectedSession {
	name: string;
	/** the .scsession, null while unsaved */
	path: string | null;
	sample_rate: number;
	/** "25", "29.97 Drop" */
	frame_rate: string;
	length_samples: number;
	/** without comments and colour, those are only in the session file */
	markers: InspectedMarker[];
	tracks: InspectedTrack[];
	/** audio files, paths relative to the session folder */
	sources: { id: number; name: string; path: string }[];
}

export interface InspectedMarker {
	id: number;
	number: number;
	name: string;
	/** "Marker", "Selection", or "None" for a location without a time */
	kind: string;
	start: number;
	end: number;
}

export interface InspectedTrack {
	id: number;
	name: string;
	/** audio, instrument, video, aux, master, … */
	kind: string;
	inactive: boolean;
	clips: InspectedClip[];
}

export interface InspectedClip {
	id: number;
	name: string;
	start: number;
	length: number;
	/** where the clip starts in its source, in samples; absent for MIDI clips */
	offset?: number;
	/** audio source id */
	source?: number;
	/** movie id (video.list) */
	video?: number;
	muted: boolean;
}

/** command "video.list" */
export interface VideoList {
	videos: { id: number; name: string; path: string; width: number; height: number }[];
}

/** The session file (written with session.save_template), the parts PostPin reads */
export interface SessionFile {
	/** the session start, in samples: sample 0 shows as this timecode */
	timecode_start: number;
	markers: FileMarker[];
}

export interface FileMarker extends InspectedMarker {
	comments: string;
	/** null: SoundCraft's default colour */
	color: [number, number, number] | null;
}

// ---------------------------------------------------------------------------------------------
// Time
// ---------------------------------------------------------------------------------------------

// SoundCraft names the NTSC rates by their rounded value
const NTSC: Record<string, number> = {
	"23.976": 24,
	"29.97": 30,
	"47.952": 48,
	"59.94": 60,
	"119.88": 120,
};

/** "29.97 Drop" → 30000/1001 drop-frame */
export function parseFrameRate(text: string): FrameRate {
	const match = /^(\d+(?:\.\d+)?)( Drop)?$/.exec(text.trim());
	if (!match) throw new Error(`Unknown SoundCraft frame rate: ${text}`);
	const [, rate, drop] = match;
	const ntsc = NTSC[rate];
	if (ntsc) return { fpsNumerator: ntsc * 1000, fpsDenominator: 1001, dropFrame: !!drop };
	if (!Number.isInteger(Number(rate))) throw new Error(`Unknown SoundCraft frame rate: ${text}`);
	return { fpsNumerator: Number(rate), fpsDenominator: 1, dropFrame: false };
}

/** The session's timing: absolute frames from SoundCraft's samples and back */
export function timingOf(
	session: Pick<InspectedSession, "sample_rate" | "frame_rate">,
	timecodeStart: number,
) {
	const frameRate = parseFrameRate(session.frame_rate);
	const sampleRate = session.sample_rate;
	const framesPerSample = frameRate.fpsNumerator / frameRate.fpsDenominator / sampleRate;
	/** absolute frame of a session sample */
	const frameAt = (samples: number) => Math.round((samples + timecodeStart) * framesPerSample);
	// the first whole frame at or after a session sample. SoundCraft keeps frame starts in whole
	// samples, so a frame that starts up to a sample earlier still counts.
	const firstFrameAt = (samples: number) =>
		Math.ceil((samples + timecodeStart - 1) * framesPerSample);
	return {
		frameRate,
		sampleRate,
		/** the first whole frame in the session */
		startFrame: firstFrameAt(0),
		frameAt,
		firstFrameAt,
		/** session sample of an absolute frame */
		samplesAt: (frame: number) => Math.round(frame / framesPerSample) - timecodeStart,
		/** the frames from `start` to `start + length` */
		frames: (start: number, length: number) => frameAt(start + length) - frameAt(start),
		/** a length in frames, e.g. into a source file */
		framesIn: (samples: number) => Math.round(samples * framesPerSample),
	};
}

export type Timing = ReturnType<typeof timingOf>;

// ---------------------------------------------------------------------------------------------
// Markers
// ---------------------------------------------------------------------------------------------

/** SoundCraft's colour for markers without their own (default theme) */
export const DEFAULT_MARKER_COLOR = "#e8c840";

/** Memory locations PostPin reads and writes: markers, and selections as ranges */
export const isMarker = (marker: InspectedMarker) =>
	marker.kind === "Marker" || marker.kind === "Selection";

const hex = (rgb: [number, number, number]) =>
	`#${rgb
		.map((c) =>
			Math.max(0, Math.min(255, Math.round(c)))
				.toString(16)
				.padStart(2, "0"),
		)
		.join("")}`;

export function toNleMarker(marker: FileMarker, timing: Timing): NleMarker {
	const frame = timing.frameAt(marker.start);
	return {
		nleId: String(marker.id),
		title: marker.name,
		description: marker.comments,
		frame,
		duration: marker.kind === "Selection" ? Math.max(0, timing.frameAt(marker.end) - frame) : 0,
		color: marker.color ? hex(marker.color) : DEFAULT_MARKER_COLOR,
		customData: null,
	};
}

/** "#rrggbb" → [r, g, b]; null for SoundCraft's default colour or no colour at all */
export function colorOf(color: string): [number, number, number] | null {
	const value = color.toLowerCase();
	if (!/^#[0-9a-f]{6}$/.test(value) || value === DEFAULT_MARKER_COLOR) return null;
	return [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16)) as [number, number, number];
}

/** markers.add */
export type AddParams =
	| { name: string; kind: "marker"; at: number }
	| { name: string; kind: "selection"; start: number; end: number };

/** markers.edit, without the marker */
export interface EditParams {
	name: string;
	comments: string;
	at: number;
	color: [number, number, number] | null;
}

/**
 * How to write a marker: edit the memory location it has, or add a new one (and delete the old
 * one, `replaces`). SoundCraft can't change a location's kind or length, only move it.
 */
export type MarkerWrite =
	| { edit: number; params: EditParams }
	| { add: AddParams; params: EditParams; replaces: number | null };

export function planMarkerWrite(
	marker: NleMarker,
	existing: InspectedMarker | undefined,
	timing: Timing,
): MarkerWrite {
	const start = timing.samplesAt(marker.frame);
	if (start < 0) throw new Error("The marker is before the start of the session");
	const params: EditParams = {
		name: marker.title,
		comments: marker.description,
		at: start,
		color: colorOf(marker.color),
	};
	// Left out: an existing location keeps its kind and length, a new one is a marker
	const duration =
		marker.duration ??
		(existing?.kind === "Selection"
			? timing.frameAt(existing.end) - timing.frameAt(existing.start)
			: 0);
	const add: AddParams =
		duration > 0
			? {
					name: marker.title,
					kind: "selection",
					start,
					end: timing.samplesAt(marker.frame + duration),
				}
			: { name: marker.title, kind: "marker", at: start };
	if (!existing) return { add, params, replaces: null };

	const range = existing.kind === "Selection";
	const length = range ? timing.frameAt(existing.end) - timing.frameAt(existing.start) : 0;
	if (range === duration > 0 && length === duration) return { edit: existing.id, params };
	return { add, params, replaces: existing.id };
}

// ---------------------------------------------------------------------------------------------
// The picture
// ---------------------------------------------------------------------------------------------

/** The range PostPin uploads, in samples, and the video clip in it */
export interface PreviewRange {
	/** absolute frames */
	startFrame: number;
	endFrame: number;
	/** session samples of those frames */
	start: number;
	end: number;
	/** the picture: the movie and where in it the range starts, in seconds */
	video: { path: string; offset: number; width: number; height: number } | null;
}

/**
 * The video clip of the session (on the first video track that plays), which is what PostPin
 * uploads, with the mix bounced along. Without one it's the whole session, which has no picture.
 * The bundled ffmpeg can't put several clips together, so a session with more than one in the
 * first video track is refused.
 */
export function previewRange(
	session: InspectedSession,
	videos: VideoList,
	timing: Timing,
): PreviewRange {
	const track = session.tracks.find(
		(t) => t.kind === "video" && !t.inactive && t.clips.some((c) => !c.muted),
	);
	const clips = track?.clips.filter((c) => !c.muted) ?? [];
	if (clips.length > 1) {
		throw new Error(
			`The video track “${track!.name}” has ${clips.length} clips. PostPin can upload one: consolidate them into one movie, or mute all but one.`,
		);
	}
	const clip = clips[0];
	if (!clip) {
		const start = Math.max(0, timing.samplesAt(timing.startFrame));
		const end = Math.max(
			session.length_samples,
			...session.tracks.flatMap((t) => t.clips.map((c) => c.start + c.length)),
		);
		const endFrame = Math.max(timing.startFrame, timing.frameAt(end));
		return {
			startFrame: timing.startFrame,
			endFrame,
			start,
			end: timing.samplesAt(endFrame),
			video: null,
		};
	}
	const movie = videos.videos.find((v) => v.id === clip.video);
	if (!movie) throw new Error(`SoundCraft doesn't list the movie of the video clip “${clip.name}”`);
	// the first whole frame of the clip, and how far into the movie that is
	const startFrame = timing.firstFrameAt(Math.max(0, clip.start));
	const endFrame = timing.frameAt(clip.start + clip.length);
	const start = Math.max(0, timing.samplesAt(startFrame));
	return {
		startFrame,
		endFrame,
		start,
		end: timing.samplesAt(endFrame),
		video: {
			path: movie.path,
			offset: Math.max(0, (clip.offset ?? 0) + start - clip.start) / timing.sampleRate,
			width: movie.width,
			height: movie.height,
		},
	};
}

/** The preview's length in seconds */
export const previewSeconds = (range: PreviewRange, timing: Timing) =>
	(range.endFrame - range.startFrame) /
	(timing.frameRate.fpsNumerator / timing.frameRate.fpsDenominator);

const fpsText = (rate: FrameRate) =>
	rate.fpsDenominator === 1
		? String(rate.fpsNumerator)
		: `${rate.fpsNumerator}/${rate.fpsDenominator}`;

/**
 * ffmpeg's arguments for the preview: the movie's part in the range with the bounced mix, as H.264
 * in the session's frame rate. Only filters the bundled ffmpeg has (tools/ffmpeg/configure-flags.sh).
 */
export function previewArgs(
	range: PreviewRange & { video: NonNullable<PreviewRange["video"]> },
	timing: Timing,
	mix: string,
	output: string,
	globalArgs: string[],
): string[] {
	return [
		...globalArgs,
		"-y",
		"-ss",
		range.video.offset.toFixed(6),
		"-i",
		range.video.path,
		"-i",
		mix,
		"-map",
		"0:v:0",
		"-map",
		"1:a:0",
		"-vf",
		`fps=${fpsText(timing.frameRate)},scale=trunc(iw/2)*2:trunc(ih/2)*2,setsar=1,format=yuv420p`,
		"-c:v",
		"libx264",
		"-preset",
		"veryfast",
		"-crf",
		"16",
		"-c:a",
		"aac",
		"-b:a",
		"320k",
		"-t",
		previewSeconds(range, timing).toFixed(6),
		"-timecode",
		formatTimecode(range.startFrame, timing.frameRate),
		"-movflags",
		"+faststart",
		output,
	];
}

// ---------------------------------------------------------------------------------------------
// Timeline snapshot
// ---------------------------------------------------------------------------------------------

const TRACK_TYPES: Record<string, Track["type"]> = {
	video: "video",
	audio: "audio",
	instrument: "audio",
};

/**
 * Video and audio tracks with their clips, over the range PostPin uploads. Media frames count in
 * the session rate from the start of the file, SoundCraft has no source timecode.
 */
export function buildSnapshot(
	session: InspectedSession,
	videos: VideoList,
	timing: Timing,
	range: PreviewRange,
): TimelineSnapshot {
	const folder = session.path ? path.dirname(session.path) : null;
	const filePath = (file: string) =>
		path.isAbsolute(file) || !folder ? file : path.join(folder, file);
	const mediaItems = new Map<string, MediaItem>();
	const media = (id: string, name: string, type: MediaItem["type"], file: string) => {
		if (!mediaItems.has(id)) {
			mediaItems.set(id, {
				id,
				name,
				type,
				filePath: filePath(file),
				frameRate: timing.frameRate,
				startTimecode: formatTimecode(0, timing.frameRate),
				metadata: {},
			});
		}
		return id;
	};

	const tracks = session.tracks.flatMap((track): Track[] => {
		const type = TRACK_TYPES[track.kind];
		if (!type || track.inactive) return [];
		const clips = track.clips
			.filter((clip) => !clip.muted)
			.map((clip): Clip => {
				const source = session.sources.find((s) => s.id === clip.source);
				const movie = videos.videos.find((v) => v.id === clip.video);
				const mediaId = movie
					? media(`video:${movie.id}`, movie.name, "video", movie.path)
					: source
						? media(`source:${source.id}`, source.name, "audio", source.path)
						: null;
				return {
					id: String(clip.id),
					name: clip.name,
					mediaId,
					startFrameIndex: timing.frameAt(clip.start),
					durationFrameCount: timing.frames(clip.start, clip.length),
					sourceStartFrameIndex:
						mediaId && clip.offset !== undefined ? timing.framesIn(clip.offset) : null,
					speed: 1,
					metadata: {},
					color: null,
				};
			});
		return [{ id: String(track.id), type, name: track.name, clips }];
	});

	return {
		id: session.path ?? session.name,
		name: session.name,
		// video tracks first, like the other hosts
		tracks: [
			...tracks.filter((t) => t.type === "video"),
			...tracks.filter((t) => t.type === "audio"),
		],
		mediaItems: [...mediaItems.values()],
		frameRate: timing.frameRate,
		startFrameIndex: range.startFrame,
		durationFrameCount: range.endFrame - range.startFrame,
		metadata: { host: "SoundCraft" },
	};
}
