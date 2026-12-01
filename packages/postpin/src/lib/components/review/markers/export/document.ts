import type { Thumbnail } from "./frame-grabber.ts";
import type { ThumbnailSize } from "./presets.ts";
import type { ExportRow } from "./rows.ts";

/** Everything a marker export prints, whatever the format */
export interface ExportDocument {
	/** The export's name */
	title: string;
	/** Organization, project and timeline; empty for guests, who don't see the team's names */
	location: string[];
	/** Marker count and date */
	details: string;
	rows: ExportRow[];
	/** By row; null where the frame could not be grabbed. Without thumbnails: null */
	thumbnails: (Thumbnail | null)[] | null;
	size: ThumbnailSize;
}

export type ExportFormat = "pdf" | "xlsx" | "csv" | "edl" | "srt" | "vtt";

/** A list to read and pass around, or a file for the editing software */
export type FormatGroup = "list" | "nle";
export const FORMAT_GROUPS: Record<FormatGroup, string> = { list: "List", nle: "For the NLE" };

export const FORMATS: Record<
	ExportFormat,
	{
		label: string;
		extension: string;
		/** Can hold the thumbnails */
		pictures: boolean;
		/** Subtitles: the markers' text over the video, always by time */
		subtitles: boolean;
		/** By timecode whatever the panel's sorting: subtitles and EDL markers */
		byTime: boolean;
		group: FormatGroup;
	}
> = {
	pdf: {
		label: "PDF",
		extension: "pdf",
		pictures: true,
		subtitles: false,
		byTime: false,
		group: "list",
	},
	xlsx: {
		label: "Excel",
		extension: "xlsx",
		pictures: true,
		subtitles: false,
		byTime: false,
		group: "list",
	},
	csv: {
		label: "CSV",
		extension: "csv",
		pictures: false,
		subtitles: false,
		byTime: false,
		group: "list",
	},
	edl: {
		label: "EDL",
		extension: "edl",
		pictures: false,
		subtitles: false,
		byTime: true,
		group: "nle",
	},
	srt: {
		label: "SRT",
		extension: "srt",
		pictures: false,
		subtitles: true,
		byTime: true,
		group: "nle",
	},
	vtt: {
		label: "WebVTT",
		extension: "vtt",
		pictures: false,
		subtitles: true,
		byTime: true,
		group: "nle",
	},
};
