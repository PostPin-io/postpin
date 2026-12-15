interface TrackConfig {
	codec: string;
	bitRate: number;
}

export interface TranscodeMessage {
	mediaId: string;
	renditions: (TrackConfig & {
		width: number;
		height: number;
	})[];
	audio: TrackConfig;
}

export interface ThumbnailMessage {
	mediaId: string;
	frame: number;
	size:
		| {
				width: number;
		  }
		| {
				height: number;
		  }
		| {
				width: number;
				height: number;
		  };
}

export interface ProbeMessage {
	mediaId: string;
	/** the original came after its proxies: store its facts, leave the snapshot as it is */
	late?: boolean;
}

export interface SetMediaProcessingDoneMessage {
	mediaId: string;
}

export interface SeekSpritesMessage {
	mediaId: string;
}

/** Checks the proxies a plugin uploaded; replaces them with a server transcode if they don't fit */
export interface VerifyProxiesMessage {
	mediaId: string;
	/** set once the job fell back to a transcode, which it then waits for */
	fallback?: boolean;
}

export interface ShotThumbnailsMessage {
	mediaId: string;
	/** Only publishes while it is still the media's shotThumbnailsGeneration */
	generation: string;
}

/** Media from before the probe stored the rotation: reads it, renders vertical video's images again */
export interface ReorientMessage {
	mediaId: string;
}

export interface MovieBarcodeMessage {
	mediaId: string;
}

export interface SceneDetectMessage {
	mediaId: string;
}

export interface CutListMessage {
	mediaId: string;
}

export type CleanupMessage = Record<string, never>;

export type DataMigrationsMessage = Record<string, never>;
