/** Category filter per project: `{ [projectId]: categoryId[] }` */
const STORAGE_KEY = "CategoryFilterByProject";
/** Before: one list for all projects, which then filtered every other project for nothing */
const LEGACY_KEY = "CategoryFilter";
const RESOLVED_KEY = "ShowClosedMarkers";

function loadShowResolved(): boolean {
	try {
		return localStorage.getItem(RESOLVED_KEY) === "true";
	} catch {
		return false; // no storage (server, blocked): closed markers stay hidden
	}
}

function load(): Record<string, string[]> {
	let raw: string | null;
	try {
		raw = localStorage.getItem(STORAGE_KEY);
	} catch {
		return {}; // no storage (server, blocked)
	}
	if (!raw) return {};
	try {
		const parsed: unknown = JSON.parse(raw);
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
		const byProject: Record<string, string[]> = {};
		for (const [projectId, ids] of Object.entries(parsed)) {
			if (!Array.isArray(ids)) continue;
			const valid = ids.filter((id): id is string => typeof id === "string");
			if (valid.length > 0) byProject[projectId] = valid;
		}
		return byProject;
	} catch {
		return {};
	}
}

/** A project's own categories; the filter only counts ids among them */
type KnownCategories = readonly { id: string }[];

// Shared between the marker panel, the video player and the timeline
class MarkerFilter {
	private byProject = $state<Record<string, string[]>>(load());
	/** Closed (done) markers are hidden unless this is on */
	showResolved = $state(loadShowResolved());
	/**
	 * Team: only the markers shared with guests, to see what they see. Not remembered: a list that
	 * comes back filtered would hide everything else unnoticed
	 */
	sharedOnly = $state(false);

	/**
	 * The categories filtered for in `projectId`, in the order of `categories`. An id the project
	 * doesn't know (a deleted category) filters nothing: no checkbox or chip could switch it off.
	 * No project (a share link, guests have no categories): none.
	 */
	categoryIds(projectId: string | undefined, categories: KnownCategories): string[] {
		const stored = projectId ? this.byProject[projectId] : undefined;
		if (!stored?.length) return [];
		return categories.filter((c) => stored.includes(c.id)).map((c) => c.id);
	}

	isActive(projectId: string, categoryId: string) {
		return this.byProject[projectId]?.includes(categoryId) ?? false;
	}

	toggle(projectId: string, categoryId: string) {
		const stored = this.byProject[projectId] ?? [];
		this.set(
			projectId,
			stored.includes(categoryId)
				? stored.filter((id) => id !== categoryId)
				: [...stored, categoryId],
		);
	}

	clear(projectId: string) {
		this.set(projectId, []);
	}

	toggleResolved() {
		this.showResolved = !this.showResolved;
		this.save();
	}

	toggleSharedOnly() {
		this.sharedOnly = !this.sharedOnly;
	}

	/**
	 * `categoryIds`: from {@link categoryIds}. `team`: false on a share link, where guests have no
	 * "shared only" filter
	 */
	apply<T extends { categoryId: string; resolvedAt?: Date | string | null; shared?: boolean }>(
		markers: T[],
		categoryIds: readonly string[],
		team = true,
	): T[] {
		const filtersCategories = categoryIds.length > 0;
		const sharedOnly = team && this.sharedOnly;
		if (this.showResolved && !filtersCategories && !sharedOnly) return markers;
		if (!filtersCategories && !sharedOnly && !markers.some((m) => m.resolvedAt)) {
			return markers;
		}
		return markers.filter(
			(m) =>
				(this.showResolved || !m.resolvedAt) &&
				(!sharedOnly || !!m.shared) &&
				(!filtersCategories || categoryIds.includes(m.categoryId)),
		);
	}

	private set(projectId: string, categoryIds: string[]) {
		const next = { ...this.byProject };
		// Empty lists aren't kept: the stored map only grows with projects that filter
		if (categoryIds.length > 0) next[projectId] = categoryIds;
		else delete next[projectId];
		this.byProject = next;
		this.save();
	}

	private save() {
		try {
			localStorage.setItem(STORAGE_KEY, JSON.stringify(this.byProject));
			localStorage.setItem(RESOLVED_KEY, String(this.showResolved));
			localStorage.removeItem(LEGACY_KEY);
		} catch {
			// private window / storage blocked: filtering just doesn't persist
		}
	}
}

export const markerFilter = new MarkerFilter();
