import {
	DEFAULT_SHARE_LINK_PRESET,
	MAX_CUSTOM_EXPIRY_DAYS,
	shareLinkPath,
	type ShareLinkPreset,
	type ShareLinkStatus,
} from "@postpin-io/shared/logic/share-links";
import type { getShareLinks } from "./share-links.remote";

/** One link as getShareLinks returns it */
export type ShareLinkRow = Awaited<ReturnType<typeof getShareLinks>>[number];

export const PRESET_LABELS: Record<ShareLinkPreset, string> = {
	"24h": "24 hours",
	"7d": "7 days",
	"30d": "30 days",
	never: "infinitely",
};

export const STATUS_LABELS: Record<ShareLinkStatus, string> = {
	active: "Active",
	expired: "Expired",
	revoked: "Revoked",
};

export const shareLinkUrl = (origin: string, token: string) => origin + shareLinkPath(token);
/** The URL without its scheme, as the list shows it */
export const shortUrl = (url: string) => url.replace(/^https?:\/\//, "");

const relative = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

export function formatExpiry(expiresAt: Date | null, now = new Date()) {
	if (!expiresAt) return "Never expires";
	const ms = expiresAt.getTime() - now.getTime();
	if (ms <= 0) return "Expired";
	const minutes = Math.round(ms / 60_000);
	if (minutes < 60) return `Expires ${relative.format(minutes, "minute")}`;
	const hours = Math.round(minutes / 60);
	if (hours < 48) return `Expires ${relative.format(hours, "hour")}`;
	return `Expires ${relative.format(Math.round(hours / 24), "day")}`;
}
export function formatLastViewed(lastViewedAt: Date | null, now = new Date()) {
	if (!lastViewedAt) return "Not opened yet";
	const minutes = Math.round((now.getTime() - lastViewedAt.getTime()) / 60_000);
	if (minutes < 1) return "Opened just now";
	if (minutes < 60) return `Opened ${relative.format(-minutes, "minute")}`;
	const hours = Math.round(minutes / 60);
	if (hours < 48) return `Opened ${relative.format(-hours, "hour")}`;
	return `Opened ${relative.format(-Math.round(hours / 24), "day")}`;
}

export const formatViews = (visits: number, guests: number) =>
	`${visits} visit${visits === 1 ? "" : "s"} · ${guests} guest${guests === 1 ? "" : "s"}`;

/** Active links on top, expired ones apart (greyed out, still renewable); revoked ones not at all */
export function partitionLinks<T extends { status: ShareLinkStatus }>(links: T[]) {
	return {
		active: links.filter((l) => l.status === "active"),
		expired: links.filter((l) => l.status === "expired"),
	};
}
/** The list order: active links first, then the expired ones (greyed out, still renewable) */
export function orderedLinks<T extends { status: ShareLinkStatus }>(links: T[]) {
	const { active, expired } = partitionLinks(links);
	return [...active, ...expired];
}

const HOUR_MS = 60 * 60 * 1000;

/** The expiry chip: hours below a day (and then a warning), days above, "expired" after, ∞ for never */
export function remainingTime(expiresAt: Date | null, now = new Date()) {
	if (!expiresAt) return { text: "∞", warn: false };
	const ms = expiresAt.getTime() - now.getTime();
	if (ms <= 0) return { text: "expired", warn: true };
	const hours = ms / HOUR_MS;
	return hours < 24
		? { text: `${Math.ceil(hours)}h`, warn: true }
		: { text: `${Math.floor(hours / 24)}d`, warn: false };
}

// ─── Form ───────────────────────────────────────────────────────────────────

/** A preset, or "custom": until the end of the day in customDate */
export type ExpiryChoice = ShareLinkPreset | "custom";

export type ShareLinkFormValues = {
	timelinePanelVisible: boolean;
	markerPanelVisible: boolean;
	note: string;
	/** null = keep the current expiry (editing only) */
	preset: ExpiryChoice | null;
	/** The day a "custom" link expires at the end of, as YYYY-MM-DD in the user's time zone; "" until one is picked */
	customDate: string;
};

/** YYYY-MM-DD of a moment, in the browser's time zone (what <input type="date"> takes) */
export function dateInputValue(date: Date) {
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** The last millisecond of a YYYY-MM-DD day in the browser's time zone; null if it isn't a date */
export function endOfDay(day: string): Date | null {
	const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
	if (!match) return null;
	const [year, month, date] = match.slice(1).map(Number) as [number, number, number];
	const end = new Date(year, month - 1, date + 1);
	end.setMilliseconds(-1);
	return end;
}

/** The days a custom expiry can be picked from: today up to MAX_CUSTOM_EXPIRY_DAYS ahead */
export function customDateRange(now = new Date()) {
	const last = new Date(now);
	last.setDate(last.getDate() + MAX_CUSTOM_EXPIRY_DAYS);
	return { min: dateInputValue(now), max: dateInputValue(last) };
}

/** A picked day is usable when it is in customDateRange */
export function isValidCustomDate(day: string, now = new Date()) {
	const { min, max } = customDateRange(now);
	return endOfDay(day) !== null && day >= min && day <= max;
}

export const newLinkValues = (): ShareLinkFormValues => ({
	timelinePanelVisible: false,
	markerPanelVisible: true,
	note: "",
	preset: DEFAULT_SHARE_LINK_PRESET,
	customDate: "",
});

export const editLinkValues = (link: {
	timelinePanelVisible: boolean;
	markerPanelVisible: boolean;
	note: string | null;
}): ShareLinkFormValues => ({
	timelinePanelVisible: link.timelinePanelVisible,
	markerPanelVisible: link.markerPanelVisible,
	note: link.note ?? "",
	preset: null,
	customDate: "",
});

/** The expiry part of the input: a chosen date, a preset, or nothing (keep) */
function expiryInput(v: ShareLinkFormValues) {
	if (v.preset === "custom") {
		const expiresAt = endOfDay(v.customDate);
		return expiresAt ? { expiresAt } : {};
	}
	return v.preset ? { preset: v.preset } : {};
}

/** Without a choice, the server falls back to DEFAULT_SHARE_LINK_PRESET */
export const toCreateInput = (exportId: string, v: ShareLinkFormValues) => ({
	exportId,
	...expiryInput(v),
	timelinePanelVisible: v.timelinePanelVisible,
	markerPanelVisible: v.markerPanelVisible,
	note: v.note,
});

/** No choice → expiry stays as it is. An empty note clears it (the server turns "" into null). */
export const toUpdateInput = (id: string, v: ShareLinkFormValues) => ({
	id,
	timelinePanelVisible: v.timelinePanelVisible,
	markerPanelVisible: v.markerPanelVisible,
	note: v.note,
	...expiryInput(v),
});
