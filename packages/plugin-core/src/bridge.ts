import type { Rendition } from "@postpin-io/shared/media/hls";
import type { HlsInfo } from "@postpin-io/shared/types/HlsIndex";
import type { FrameRate, TimelineSnapshot } from "@postpin-io/shared/types/TimelineSnapshot";
import { type ProbedMedia } from "@postpin-io/shared/media/probe";

export interface PaletteColor {
	id: string;
	hex: string;
	/**
	 * display name, when the id isn't one (e.g. Pro Tools color indices)
	 */
	name?: string;
}

export type ColorPalette = PaletteColor[] | "rgb";

export interface Capabilities {
	/**
	 * host name shown to users, e.g. "Resolve" or "Pro Tools"
	 */
	hostName: string;
	/**
	 * fixed host colours, or "rgb" when the host takes any colour (Reaper)
	 */
	palette: ColorPalette;
	renderPresets: boolean;
	/** When set, pick a preset file instead of listing the editor's templates. */
	renderPresetFile?: "epr";
	/** After Effects can also hand the disk render to the Media Encoder panel. */
	mediaEncoderDisk?: boolean;
	renderToDisk: boolean;
	snapshotClips: boolean;
	/**
	 * whether the host has a native custom data field; adapters without one emulate it,
	 * e.g. with a tag in the marker comment that users can see
	 */
	customMarkerData: boolean;
	/**
	 * whether the host can add marker categories of its own (Baselight). Then a PostPin category
	 * named after the host and a category ("Baselight VFX") the host lacks is added there, see
	 * NleBridge.ensureCategories
	 */
	createsCategories?: boolean;
	/**
	 * whether the host can move its playhead to a frame (NleBridge.seekTo), so a click on a marker
	 * in the plugin finds it in the timeline
	 */
	seeks?: boolean;
	/**
	 * whether the plugin can read where the playhead is (NleBridge.getPlayhead), so the marker
	 * lanes show it and follow it
	 */
	readsPlayhead?: boolean;
	/**
	 * whether the host can render a part of the timeline: renderPreview and renderToDisk take a
	 * FrameRange, and NleBridge.getRenderRange reads the program's In and Out points
	 */
	rendersRange?: boolean;
}

/** A part of the timeline in absolute frames (like NleMarker.frame), `end` not included */
export interface FrameRange {
	start: number;
	end: number;
}

/** What the plugin needs to offer a render range for the open timeline */
export interface RenderRangeInfo {
	frameRate: FrameRate;
	/** what renders without a range */
	timeline: FrameRange;
	/**
	 * the program's In and Out points (After Effects: the work area, REAPER: the time selection),
	 * null when none are set
	 */
	inOut: FrameRange | null;
	/**
	 * why the render may not look like the timeline, e.g. Resolve stretching it into an output
	 * resolution of another shape; shown next to the range, the upload still runs
	 */
	renderWarning?: string;
}

/** A category for the host to add: its name there (without the host's) and colour */
export interface NewCategory {
	name: string;
	/** "#rrggbb" */
	hex: string;
}

export interface NleMarker {
	/**
	 * stable id of the marker in the NLE, unique within the timeline. PostPin stores it as the
	 * marker's nleId to recognize markers it already has. For setMarkers: the marker to update,
	 * null to add a new one.
	 */
	nleId: string | null;
	title: string;
	description: string;
	/**
	 * absolute timeline frame; adapters convert from their own units
	 */
	frame: number;
	/**
	 * length in frames, 0 = point marker. Left out: new markers get 0, existing ones keep theirs.
	 */
	duration?: number;
	/**
	 * palette id, or "#rrggbb" when palette is "rgb"
	 */
	color: string;
	/**
	 * custom data, or null when the marker has none. Adapters must round-trip it,
	 * natively or emulated (see Capabilities.customMarkerData)
	 */
	customData: string | null;
}

/** What setMarkers did with one marker */
export interface SetMarkerResult {
	/** the marker's id in the NLE, null when it couldn't be written */
	nleId: string | null;
	/** why it couldn't be written */
	error?: string;
}

export interface RenderProgress {
	percent: number;
	estimatedTimeRemainingMs: number;
}

export interface UploadPartUrl {
	partNumber: number;
	url: string;
}

export interface UploadedPart {
	partNumber: number;
	etag: string;
}

export interface UploadProgress {
	uploadedBytes: number;
	totalBytes: number;
}

export interface Settings {
	renderToDisk: boolean;
	outputPath: string;
	filename: string;
	/** render preset for the disk render, empty when none is chosen yet */
	renderPreset: string;
	/** Keep the AE template and the Media Encoder preset independent. */
	diskRenderer?: "native" | "ame";
	mediaEncoderPreset?: string;
	mediaEncoderFilename?: string;
	/** the destinations chosen per NLE timeline, as JSON (see ui/targets.ts) */
	targets?: string;
	/** render between the program's In and Out points instead of the typed ones */
	useInOut?: boolean;
}

/** An extra render into a folder of the user's choice, next to the upload */
export interface DiskRenderOptions {
	/** one of getRenderPresets(), or the path returned by pickRenderPreset() */
	preset: string;
	targetDir: string;
	/** The Media Encoder panel requires the full output name, including extension. */
	mediaEncoder?: boolean;
	/** Without extension for native renders. Empty uses the editor's default. */
	filename: string;
	/** renders only this part of the timeline (Capabilities.rendersRange), left out the whole */
	range?: FrameRange;
}

export interface LoginCode {
	userCode: string;
	verificationUri: string;
}

export interface TimelineInfo {
	name: string;
	id: string;
	projectId: string;
	projectName: string;
	thumbnailDataUrl?: string;
	/**
	 * absolute frame the timeline starts at (01:00:00:00 at 25 fps is 90000), for exports that
	 * start elsewhere, see sync.ts
	 */
	startFrame?: number;
}

// Communication to the editor plugin
export interface NleBridge {
	getCapabilities(): Promise<Capabilities>;
	getProjectId(): Promise<string>;
	getTimelineInfo(): Promise<TimelineInfo | null>;
	getMarkers(): Promise<NleMarker[]>;
	/**
	 * writes the markers and returns what became of each, in the same order. A marker whose nleId
	 * still exists in the timeline is updated (and moved to its frame), the others are added.
	 * A marker that can't be written doesn't stop the others: its result has the error.
	 */
	setMarkers(markers: NleMarker[]): Promise<SetMarkerResult[]>;
	/**
	 * deletes the markers with these ids; ids no longer in the timeline are skipped.
	 * Throws when some couldn't be deleted, after deleting the rest.
	 */
	removeMarkers(nleIds: string[]): Promise<void>;
	clearMarkers(): Promise<void>;
	/**
	 * adds the categories the host doesn't have yet (by name, without case) and returns the palette
	 * after. A category it couldn't add is missing from it. Only called when
	 * Capabilities.createsCategories is set.
	 */
	ensureCategories?(categories: NewCategory[]): Promise<PaletteColor[]>;
	/**
	 * moves the playhead of the open timeline to this absolute frame (like NleMarker.frame). Only
	 * called when Capabilities.seeks is set.
	 */
	seekTo?(frame: number): Promise<void>;
	/**
	 * the absolute frame (like NleMarker.frame) the playhead of the open timeline is on, null when
	 * no timeline is open. Asked a few times a second while the marker lanes show, so it has to be
	 * cheap. Only called when Capabilities.readsPlayhead is set.
	 */
	getPlayhead?(): Promise<number | null>;
	/**
	 * the open timeline's frame rate, length and In/Out points, null when no timeline is open.
	 * Asked every few seconds while the Upload tab shows, so it has to be cheap. Only called when
	 * Capabilities.rendersRange is set.
	 */
	getRenderRange?(): Promise<RenderRangeInfo | null>;
	getRenderPresets(): Promise<string[]>;
	/** Native path, or an empty string on cancel. For editors with file-based presets. */
	pickRenderPreset?(): Promise<string>;
	/**
	 * renders the current timeline for the upload and returns the file's path. With a range
	 * (only when Capabilities.rendersRange is set) only that part, the program's own In and Out
	 * points don't count then.
	 */
	renderPreview(
		onProgress: (progress: RenderProgress) => void,
		range?: FrameRange,
	): Promise<string>;
	/**
	 * renders the current timeline with a preset into a folder and returns the file's path.
	 * Only called when Capabilities.renderToDisk is set, the others may throw.
	 */
	renderToDisk(
		options: DiskRenderOptions,
		onProgress: (progress: RenderProgress) => void,
	): Promise<string>;
	buildTimelineSnapshot(): Promise<TimelineSnapshot | null>;
}

// Communication to the host app
export interface HostBridge {
	getServerUrl(): Promise<string>;
	getDefaultServerUrl(): Promise<string>;
	getSession(): Promise<unknown>;
	/**
	 * An empty serverUrl selects the hosted server. Returns false when cancelled.
	 */
	login(serverUrl: string, onCode: (code: LoginCode) => void): Promise<boolean>;
	cancelLogin(): Promise<void>;
	logout(): Promise<void>;
	/**
	 * returns an unsubscribe function
	 */
	onSessionChanged(listener: (session: unknown) => void): () => void;
	getSettings(): Promise<Settings>;
	saveSettings(settings: Settings): Promise<void>;
	getFileSize(path: string): Promise<number>;
	uploadFile(
		path: string,
		partSize: number,
		parts: UploadPartUrl[],
		onProgress: (progress: UploadProgress) => void,
	): Promise<UploadedPart[]>;
	/**
	 * a path on the PostPin server, or an absolute https URL elsewhere (e.g. a release download)
	 */
	openInBrowser(path: string): Promise<void>;
	pickDirectory(): Promise<string>;
	/**
	 * progress bar on the app's dock / taskbar icon, 0 to 1, null removes it
	 */
	setProgress(fraction: number | null): Promise<void>;
	/** Session token for the api, null if not signed in */
	getToken(): Promise<string | null>;

	// Encoding the review proxies with the bundled ffmpeg. Hosts without it leave these out, then
	// the server encodes.
	/** size, rotation and audio of a rendered file */
	probe?(path: string): Promise<ProbedMedia>;
	/**
	 * encodes `input` with hlsArgs() into temporary files, one per rendition in the same order;
	 * `onProgress` gets 0 to 1
	 */
	transcode?(
		input: string,
		renditions: Rendition[],
		hasAudio: boolean,
		onProgress: (fraction: number) => void,
	): Promise<EncodedProxy[]>;
	/** deletes a file transcode() wrote */
	removeFile?(path: string): Promise<void>;

	/** Only for hosts that update themselves (PostPin Desktop) */
	updater?: Updater;
}

/**
 * Uploading video files from this machine, without an editing program (PostPin Desktop). The
 * host needs probe() and transcode() to encode the review versions here, else the server does.
 */
export interface FileSource {
	/** the path of a file dropped on the window */
	pathOf(file: File): string;
	/** the system's file dialog; empty when cancelled */
	pickVideoFiles(): Promise<string[]>;
	/** postpin://upload links from the web app; returns an unsubscribe function */
	onUploadRequest(listener: (request: UploadRequest) => void): () => void;
}

/** What a postpin://upload link asks for; left out, the user chooses */
export interface UploadRequest {
	/** the web app's origin, to tell links for another server apart */
	serverUrl?: string;
	projectId?: string;
	timelineId?: string;
}

export type { ProbedMedia };

export interface EncodedProxy {
	path: string;
	/** byte ranges from the playlist, see parseHlsPlaylist() */
	hls: HlsInfo;
	bytes: number;
}

export interface AvailableUpdate {
	/** release, e.g. "1.4.2" */
	version: string;
	/** the API version the release speaks, null when it couldn't be read */
	apiVersion: number | null;
}

export interface Updater {
	/** the newest release when it's newer than the running one, else null */
	check(): Promise<AvailableUpdate | null>;
	/** downloads the update check() found */
	download(onProgress: (fraction: number) => void): Promise<void>;
	/** quits and restarts into the downloaded update */
	install(): Promise<void>;
}
