// Pure conversions between FLAPI values and PostPin's types, no I/O. Shapes from the FLAPI docs
// of Baselight LOOK 7.0.3 (doc/flapi/nodejs.html), not checked against a live Baselight yet.
//
// A Baselight scene is PostPin's timeline, its job the project. Timeline marks are PostPin's
// markers: a mark has a frame, a category (which gives its colour) and a note, but no title,
// length or custom data. So the note's first line is the title and the rest the description, and
// the custom data goes into the scene's custom data, keyed by mark id. Marks can't be edited
// through FLAPI, an update deletes the mark and adds a new one.

import type { NleMarker, PaletteColor } from "@postpin-io/plugin-core/bridge";
import { formatTimecode, parseTimecode } from "@postpin-io/shared/logic/timecode";
import type {
	Clip,
	FrameRate,
	MediaItem,
	TimelineSnapshot,
} from "@postpin-io/shared/types/TimelineSnapshot";

/** What postpin_baselight.py writes into postpin.json */
export interface Announcement {
	port: number;
	/** the script's process, which lives as long as Baselight; null when unknown */
	pid: number | null;
}

export function parseAnnouncement(text: string): Announcement | null {
	try {
		const data = JSON.parse(text) as { port?: unknown; pid?: unknown };
		const port = Number(data.port);
		if (!Number.isInteger(port) || port <= 0 || port > 65535) return null;
		const pid = Number(data.pid);
		return { port, pid: Number.isInteger(pid) && pid > 0 ? pid : null };
	} catch {
		return null;
	}
}

// ---------------------------------------------------------------------------------------------
// Time
// ---------------------------------------------------------------------------------------------

/** FLAPI's timecode value, { _type: "timecode", h, m, s, f, fps } */
export interface FlapiTimecode {
	h: number;
	m: number;
	s: number;
	f: number;
	/** frames per second, negative for special rates: -30 is 29.97 drop frame, -31 59.94 drop frame */
	fps: number | string;
}

export const isTimecode = (value: unknown): value is FlapiTimecode =>
	!!value &&
	typeof value === "object" &&
	["h", "m", "s", "f"].every((key) => typeof (value as Record<string, unknown>)[key] === "number");

/** Whether a timecode counts drop frame (fps -30 and -31) */
export const isDropFrame = (tc: FlapiTimecode | null) =>
	!!tc && (Number(tc.fps) === -30 || Number(tc.fps) === -31);

/** The scene's working frame rate (fps as a number, 23.976 and friends as NTSC rates) */
export function frameRateOf(fps: number, dropFrame: boolean): FrameRate {
	if (!Number.isFinite(fps) || fps <= 0) {
		throw new Error(`Baselight reported a frame rate PostPin can't read: ${fps}`);
	}
	const ntsc = Math.round(fps * 1.001);
	if (Math.abs(fps - ntsc / 1.001) < 1e-3 && Math.abs(fps - ntsc) > 1e-3) {
		return { fpsNumerator: ntsc * 1000, fpsDenominator: 1001, dropFrame };
	}
	return { fpsNumerator: Math.round(fps), fpsDenominator: 1, dropFrame: false };
}

/** The frame a timecode stands for at `rate` */
export function timecodeToFrame(tc: FlapiTimecode, rate: FrameRate): number {
	const pad = (value: number) => String(value).padStart(2, "0");
	const sep = rate.dropFrame ? ";" : ":";
	return parseTimecode(`${pad(tc.h)}:${pad(tc.m)}:${pad(tc.s)}${sep}${pad(tc.f)}`, rate);
}

export interface Timing {
	frameRate: FrameRate;
	/** absolute frame = timeline frame + offset */
	offset: number;
	/** absolute frame the scene starts at */
	startFrame: number;
}

/**
 * The scene's timing from its working frame rate, its first frame and that frame's record
 * timecode
 */
export function timingOf(
	fps: number,
	startFrame: number,
	startTimecode: FlapiTimecode | null,
): Timing {
	const frameRate = frameRateOf(fps, isDropFrame(startTimecode));
	const start = startTimecode ? timecodeToFrame(startTimecode, frameRate) : 0;
	return { frameRate, offset: start - startFrame, startFrame: start };
}

// ---------------------------------------------------------------------------------------------
// Colours and categories
// ---------------------------------------------------------------------------------------------

/** FLAPI's CategoryInfo */
export interface CategoryInfo {
	Key: string;
	Name: string;
	ReadOnly?: unknown;
	/** RGBA */
	Colour: number[];
}

/** An RGBA colour as "#rrggbb"; FLAPI colours are 0 to 1, values above 1 count as 0 to 255 */
export function rgbaToHex(rgba: unknown): string | null {
	if (!Array.isArray(rgba) || rgba.length < 3) return null;
	const rgb = rgba.slice(0, 3).map(Number);
	if (rgb.some((c) => !Number.isFinite(c))) return null;
	const scale = rgb.some((c) => c > 1) ? 1 : 255;
	return `#${rgb
		.map((c) =>
			Math.max(0, Math.min(255, Math.round(c * scale)))
				.toString(16)
				.padStart(2, "0"),
		)
		.join("")}`;
}

/** "#rrggbb" as FLAPI's RGBA colour, 0 to 1; null when it isn't one */
export function hexToRgba(hex: string): number[] | null {
	const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
	if (!match) return null;
	const value = parseInt(match[1]!, 16);
	const channel = (shift: number) => Math.round((((value >> shift) & 0xff) / 255) * 1000) / 1000;
	return [channel(16), channel(8), channel(0), 1];
}

/**
 * The categories to add: the ones the scene has under no name, neither as mark nor as strip
 * category (set_category would overwrite a strip category's colour), once each
 */
export function categoriesToAdd<T extends { name: string }>(
	wanted: T[],
	existing: Pick<CategoryInfo, "Key" | "Name">[],
): T[] {
	const taken = new Set(existing.flatMap((c) => [c.Key, c.Name].map((n) => n?.toLowerCase())));
	const result = new Map<string, T>();
	for (const category of wanted) {
		const key = category.name.trim().toLowerCase();
		if (key && !taken.has(key) && !result.has(key)) result.set(key, category);
	}
	return [...result.values()];
}

const FALLBACK_HEX = "#808080";

/** Mark categories as PostPin's palette: the category key is the id, its name is shown */
export function paletteOf(categories: CategoryInfo[]): PaletteColor[] {
	return categories.map((category) => ({
		id: category.Key,
		hex: rgbaToHex(category.Colour) ?? FALLBACK_HEX,
		...(category.Name && category.Name !== category.Key && { name: category.Name }),
	}));
}

/** The category a marker gets: its colour when that's a category, else the first one */
export function categoryFor(color: string, categories: CategoryInfo[]): string {
	return (categories.find((category) => category.Key === color) ?? categories[0])?.Key ?? color;
}

// ---------------------------------------------------------------------------------------------
// Marks
// ---------------------------------------------------------------------------------------------

/** Title and description in one note: the title is the first line */
export function noteOf(title: string, description: string): string {
	const oneLineTitle = title.replace(/\s*\n\s*/g, " ").trim();
	return description ? `${oneLineTitle}\n${description}` : oneLineTitle;
}

export function splitNote(note: string | null): { title: string; description: string } {
	if (!note) return { title: "", description: "" };
	const newline = note.indexOf("\n");
	if (newline < 0) return { title: note.trim(), description: "" };
	return { title: note.slice(0, newline).trim(), description: note.slice(newline + 1) };
}

/** A timeline mark as read from Baselight */
export interface MarkInfo {
	id: number;
	/** timeline frame */
	frame: number;
	note: string | null;
	category: string;
}

/** Scene custom data key for PostPin's marker data: { [markId]: customData } */
export const MARKER_DATA_KEY = "postpin.markers";

/** The scene's marker data (the custom data value may come back as an object or a JSON string) */
export function parseMarkerData(value: unknown): Record<string, string> {
	let data = value;
	if (typeof data === "string") {
		try {
			data = JSON.parse(data);
		} catch {
			return {};
		}
	}
	if (!data || typeof data !== "object" || Array.isArray(data)) return {};
	return Object.fromEntries(
		Object.entries(data).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
	);
}

/** Keeps only the data of marks that still exist, so deleted marks don't pile up */
export function pruneMarkerData(data: Record<string, string>, markIds: Iterable<number>) {
	const keep = new Set([...markIds].map(String));
	return Object.fromEntries(Object.entries(data).filter(([id]) => keep.has(id)));
}

export function toNleMarker(
	mark: MarkInfo,
	timing: Timing,
	data: Record<string, string>,
): NleMarker {
	return {
		nleId: String(mark.id),
		...splitNote(mark.note),
		frame: Math.round(mark.frame) + timing.offset,
		duration: 0,
		color: mark.category,
		customData: data[String(mark.id)] ?? null,
	};
}

/** The id of a mark from an nleId, null when it isn't one */
export function markIdOf(nleId: string | null): number | null {
	if (!nleId || !/^\d+$/.test(nleId)) return null;
	return Number(nleId);
}

// ---------------------------------------------------------------------------------------------
// Scene path
// ---------------------------------------------------------------------------------------------

/** "host:job:scene" (the scene part may hold folders, "folder/scene") */
export function parseScenePath(pathname: string): { host: string; job: string; scene: string } {
	const [host = "", job = "", ...rest] = pathname.split(":");
	const scene = rest.join(":");
	if (!job || !scene)
		throw new Error(`Baselight reported a scene path PostPin can't read: ${pathname}`);
	return { host, job, scene };
}

/** The scene's name without its folders */
export const sceneName = (scene: string) => scene.split("/").pop() || scene;

// ---------------------------------------------------------------------------------------------
// Timeline snapshot
// ---------------------------------------------------------------------------------------------

/** What the adapter reads per shot */
export interface ShotInfo {
	id: number;
	/** timeline frames, end exclusive */
	startFrame: number;
	endFrame: number;
	/** the media's rate, null when Baselight has none */
	fps: number | null;
	srcStartTimecode: FlapiTimecode | null;
	/** the media file (movie) or sequence template ("/path/A001.%.6F.dpx"), null for blanks */
	filePath: string | null;
	name: string;
	/** the shot's first category, for its colour */
	category: string | null;
}

export interface SceneInfo {
	id: string;
	name: string;
	timing: Timing;
	endFrame: number;
	categories: CategoryInfo[];
}

/**
 * The snapshot of a scene: Baselight's timeline is one stack of shots, so one video track.
 * Media items are the shots' files, one per path.
 */
export function buildSnapshot(scene: SceneInfo, shots: ShotInfo[]): TimelineSnapshot {
	const { frameRate, offset } = scene.timing;
	const media = new Map<string, MediaItem>();
	const clips = shots.map((shot): Clip => {
		let mediaId: string | null = null;
		let sourceStart: number | null = null;
		if (shot.filePath) {
			const rate = shot.fps ? frameRateOf(shot.fps, isDropFrame(shot.srcStartTimecode)) : frameRate;
			mediaId = shot.filePath;
			if (shot.srcStartTimecode) {
				try {
					sourceStart = timecodeToFrame(shot.srcStartTimecode, rate);
				} catch {
					// a timecode out of range for the rate, the clip keeps no source frame
				}
			}
			if (!media.has(mediaId)) {
				media.set(mediaId, {
					id: mediaId,
					name: shot.filePath.split("/").pop() ?? shot.filePath,
					type: "video",
					filePath: shot.filePath,
					frameRate: rate,
					// the shot's own source timecode, Baselight has the file's only via the sequence
					startTimecode: formatTimecode(sourceStart ?? 0, rate),
					metadata: {},
				});
			}
		}
		const category = shot.category
			? scene.categories.find((c) => c.Key === shot.category)
			: undefined;
		const hex = category ? rgbaToHex(category.Colour) : null;
		return {
			id: String(shot.id),
			name: shot.name,
			mediaId,
			startFrameIndex: Math.round(shot.startFrame) + offset,
			durationFrameCount: Math.round(shot.endFrame - shot.startFrame),
			sourceStartFrameIndex: sourceStart,
			speed: 1,
			metadata: {},
			color: category && hex ? { name: category.Name || category.Key, hex } : null,
		};
	});
	const lastEnd = clips.reduce(
		(end, clip) => Math.max(end, clip.startFrameIndex + clip.durationFrameCount),
		scene.timing.startFrame,
	);
	return {
		id: scene.id,
		name: scene.name,
		tracks: [{ id: "shots", type: "video", name: "Shots", clips }],
		mediaItems: [...media.values()],
		frameRate,
		startFrameIndex: scene.timing.startFrame,
		durationFrameCount: lastEnd - scene.timing.startFrame,
		metadata: { host: "Baselight" },
	};
}

// ---------------------------------------------------------------------------------------------
// Render
// ---------------------------------------------------------------------------------------------

/** FLAPI's RenderFileTypeInfo and RenderCodecInfo, the parts PostPin reads */
export interface FileTypeInfo {
	Key: string;
	Text: string;
	Extensions?: string[];
}

export interface CodecInfo {
	Key: string;
	Text: string;
}

/** An MP4 movie type, else QuickTime: the movie types whose extensions include it */
export function pickMovieType(types: FileTypeInfo[]): FileTypeInfo | null {
	const withExtension = (ext: string) =>
		types.find((type) => type.Extensions?.some((e) => e.replace(/^\./, "").toLowerCase() === ext));
	return withExtension("mp4") ?? withExtension("mov") ?? null;
}

export const pickVideoCodec = (codecs: CodecInfo[]) =>
	codecs.find((codec) => /h\.?264|avc/i.test(`${codec.Key} ${codec.Text}`)) ?? null;

export const pickAudioCodec = (codecs: CodecInfo[]) =>
	codecs.find((codec) => /aac/i.test(`${codec.Key} ${codec.Text}`)) ?? null;

/**
 * Colour spaces for the upload, which plays in browsers: FilmLight's Web Video space (Baselight
 * 7, Rec.709 for the ~1.96 gamma browsers and Apple devices decode with), else Rec.1886.
 */
const WEB_COLOUR_SPACES = ["WebVideo_Rec709_2025", "Video_Full"];
/** Rec.709 display spaces a deliverable may already use; PostPin keeps them */
const KEPT_COLOUR_SPACES = new Set([...WEB_COLOUR_SPACES, "sRGB", "sRGB_Display"]);

/** QuickTime colour tags (RenderDeliverable.ColourSpaceTag) */
export const NCLC_LEGACY = 0;
export const NCLC_AUTOMATIC = 1;

/**
 * The colour space the upload renders in and its QuickTime tag. The scene's deliverable often
 * has none ("None" renders the stack output, the working space, e.g. T-Log), or one that browsers
 * can't show (P3 at 2.6 gamma, PQ), so only Rec.709 display spaces are taken from it. Rec.1886
 * keeps the legacy tag: the automatic one leaves its transfer unspecified, the legacy one says
 * BT.709 like the others. Null when Baselight has none of them.
 */
export function pickRenderColourSpace(
	template: string | null | undefined,
	available: string[],
): { space: string; tag: number } | null {
	const has = new Set(available);
	const space =
		template && KEPT_COLOUR_SPACES.has(template) && has.has(template)
			? template
			: WEB_COLOUR_SPACES.find((name) => has.has(name));
	if (!space) return null;
	return { space, tag: space === "Video_Full" ? NCLC_LEGACY : NCLC_AUTOMATIC };
}

/** FLAPI's ShotInfo, from Scene.get_shot_ids */
export interface ShotRange {
	ShotId: number;
	StartFrame: number;
	EndFrame: number;
}

/**
 * The selected shots as one range of scene frames (end not included), from the first one's start
 * to the last one's end; null when none is selected. Baselight has no In and Out points, the
 * selected shots stand in for them.
 */
export function selectionRange(
	shots: ShotRange[],
	selected: number[],
): { start: number; end: number } | null {
	const ids = new Set(selected);
	const chosen = shots.filter((shot) => ids.has(shot.ShotId));
	if (chosen.length === 0) return null;
	return {
		start: Math.min(...chosen.map((shot) => shot.StartFrame)),
		end: Math.max(...chosen.map((shot) => shot.EndFrame)),
	};
}

/** FLAPI's RenderDeliverable, the parts PostPin reads */
export interface Deliverable {
	Name: string;
	Disabled?: number;
	RenderColourSpace?: string | null;
	[key: string]: unknown;
}

/** Name of the deliverable a colourist sets up for PostPin's uploads, without case */
export const POSTPIN_DELIVERABLE = "PostPin";

/**
 * The deliverable the upload renders with. One named "PostPin" (enabled or not: disabled, it
 * stays out of the scene's own renders) is the colourist's choice and keeps its colour space
 * (`own`). Else the first enabled one, whose colour space PostPin picks (pickRenderColourSpace).
 */
export function pickTemplate(
	deliverables: Deliverable[],
): { template: Deliverable; own: boolean } | null {
	const own = deliverables.find(
		(deliverable) =>
			typeof deliverable.Name === "string" &&
			deliverable.Name.trim().toLowerCase() === POSTPIN_DELIVERABLE.toLowerCase(),
	);
	if (own) return { template: own, own: true };
	const first = deliverables.find((deliverable) => !deliverable.Disabled);
	return first ? { template: first, own: false } : null;
}
