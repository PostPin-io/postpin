const STORAGE_KEY = "CategoryFilter";
const RESOLVED_KEY = "ShowClosedMarkers";

function loadShowResolved(): boolean {
	try {
		return localStorage.getItem(RESOLVED_KEY) === "true";
	} catch {
		return false; // no storage (server, blocked): closed markers stay hidden
	}
}

function load(): string[] {
	if (typeof localStorage === "undefined") return [];
	let raw: string | null;
	try {
		raw = localStorage.getItem(STORAGE_KEY);
	} catch {
		return []; // storage blocked
	}
	if (!raw) return [];
	try {
		const parsed: unknown = JSON.parse(raw);
		if (Array.isArray(parsed)) return parsed.filter((id) => typeof id === "string");
	} catch {
		// Older versions stored a single plain category id
	}
	return [raw];
}

// Shared between the marker panel, the video player and the timeline
class MarkerFilter {
	categoryIds = $state<string[]>(load());
	/** Closed (done) markers are hidden unless this is on */
	showResolved = $state(loadShowResolved());
	/**
	 * Team: only the markers shared with guests, to see what they see. Not remembered: a list that
	 * comes back filtered would hide everything else unnoticed
	 */
	sharedOnly = $state(false);

	isActive(categoryId: string) {
		return this.categoryIds.includes(categoryId);
	}

	toggle(categoryId: string) {
		this.categoryIds = this.isActive(categoryId)
			? this.categoryIds.filter((id) => id !== categoryId)
			: [...this.categoryIds, categoryId];
		this.save();
	}

	toggleResolved() {
		this.showResolved = !this.showResolved;
		this.save();
	}

	clear() {
		this.categoryIds = [];
		this.save();
	}

	toggleSharedOnly() {
		this.sharedOnly = !this.sharedOnly;
	}

	/** `team`: false on a share link, where guests have no "shared only" filter */
	apply<T extends { categoryId: string; resolvedAt?: Date | string | null; shared?: boolean }>(
		markers: T[],
		team = true,
	): T[] {
		const filtersCategories = this.categoryIds.length > 0;
		const sharedOnly = team && this.sharedOnly;
		if (this.showResolved && !filtersCategories && !sharedOnly) return markers;
		if (!filtersCategories && !sharedOnly && !markers.some((m) => m.resolvedAt)) {
			return markers;
		}
		return markers.filter(
			(m) =>
				(this.showResolved || !m.resolvedAt) &&
				(!sharedOnly || !!m.shared) &&
				(this.categoryIds.length === 0 || this.categoryIds.includes(m.categoryId)),
		);
	}

	private save() {
		try {
			localStorage.setItem(STORAGE_KEY, JSON.stringify(this.categoryIds));
			localStorage.setItem(RESOLVED_KEY, String(this.showResolved));
		} catch {
			// private window / storage blocked: filtering just doesn't persist
		}
	}
}

export const markerFilter = new MarkerFilter();
