<script lang="ts">
	import { page } from "$app/state";
	import { tick, untrack } from "svelte";
	import { SvelteSet } from "svelte/reactivity";
	import Archive from "@lucide/svelte/icons/archive";
	import {
		hasCommandKey,
		isApplePlatform,
		isInsideOverlay,
		isTypingTarget,
	} from "#lib/keyboard.ts";
	import Marker from "./Marker.svelte";
	import UpdateMarker from "./UpdateMarker.svelte";
	import MarkerFilterBar from "./MarkerFilterBar.svelte";
	import ResponseMarker from "./ResponseMarker.svelte";
	import MobileMarkerModal from "./MobileMarkerModal.svelte";
	import ExportMarkersModal from "./export/ExportMarkersModal.svelte";
	import type { VideoSource } from "../player/VideoPlayer.svelte";
	import { markerFilter } from "./marker-filter.svelte.ts";
	import { defaultCategory } from "./default-category.svelte.ts";
	import {
		filterMarkers,
		ownMarkerAt,
		selectRange as selectRangeOf,
		sortMarkers as sortMarkersBy,
		SORT_FIELDS,
		type SortField,
	} from "./marker-list.ts";
	import Ellipsis from "@lucide/svelte/icons/ellipsis";
	import { Pane, Splitpanes } from "svelte-splitpanes";
	import { useShare } from "../share-context.ts";
	import { markersKey } from "./marker-scope.ts";
	import DiamondPlus from "@lucide/svelte/icons/diamond-plus";
	import { signalGuide } from "#lib/components/guides/guide-signals.svelte.ts";
	import { guideState } from "#lib/components/guides/guide-state.svelte.ts";
	import {
		getMarkers,
		getCategories,
		createMarker,
		pasteMarkers as pasteMarkersRemote,
		updateMarker,
		deleteMarkers,
		setMarkersResolved,
		setMarkersShared,
		createCategory,
		getMarkerClipboard,
		setMarkerClipboard,
		clearMarkerClipboard,
	} from "./markers.remote.ts";
	import { useMarkerHistory } from "./marker-history.svelte.ts";
	import BatchUpdateMarkers from "./BatchUpdateMarkers.svelte";
	import MarkerColumnHeader from "./MarkerColumnHeader.svelte";
	import { markerColumns } from "./marker-columns.svelte.ts";
	import { fitMarkerColumns, markerGridTemplate, markerTitleOffset } from "./marker-columns.ts";
	import PasteQuestion from "./PasteQuestion.svelte";
	import type {
		PasteFrameRateChoice,
		PasteOutsideChoice,
		PastePartialChoice,
	} from "@postpin-io/shared/logic/paste";
	import type { FrameRate } from "@postpin-io/shared/types/TimelineSnapshot";
	import ChevronUp from "@lucide/svelte/icons/chevron-up";
	import ChevronLeft from "@lucide/svelte/icons/chevron-left";
	import SquarePen from "@lucide/svelte/icons/square-pen";
	import Eye from "@lucide/svelte/icons/eye";
	import Layers from "@lucide/svelte/icons/layers";
	import ChevronDown from "@lucide/svelte/icons/chevron-down";
	import ChevronRight from "@lucide/svelte/icons/chevron-right";
	import { isInTimeline, lastFrameOf, type FrameRange } from "@postpin-io/shared/logic/ranges";
	import { rangeFromMarks, type InOut } from "../timeline/timeline-view.ts";

	interface Props {
		exportId: string;
		currentFrame: number;
		/** In and out point from the timeline: the next marker spans them */
		inOut?: InOut;
		/** Called after a marker was created from inOut, to clear it */
		onrangeused?: () => void;
		onseek: (frame: number) => void;
		startFrame: number;
		frameRate: FrameRate;
		/** Timeline length in frames */
		frameCount: number;
		/** Phones: markers are edited in a fullscreen modal instead of the pane below the list */
		mobile?: boolean;
		/** Tall review layout: list and editor side by side, as long as both get enough room */
		columns?: boolean;
		/** Where the add-marker button is, for the hint in the empty list */
		addButtonPlace?: string;
		/** The review shows the selected markers' pointers on the picture */
		selectedMarkerIds?: string[];
		/** For the marker export: its heading and file name */
		exportName?: string;
		/** Organization, project and timeline names for the marker export; null for guests */
		location?: { organization: string; project: string; timeline: string } | null;
		/** What the review plays: the marker export grabs its thumbnails from it */
		videoSource?: VideoSource;
		/**
		 * May add no markers here (a Viewer): the list only shows them. No editor below or beside it
		 * (a selected marker opens in the list instead), no M, no pasting
		 */
		readOnly?: boolean;
	}
	let {
		exportId,
		currentFrame,
		inOut = { in: null, out: null },
		onrangeused,
		onseek,
		frameRate,
		startFrame,
		frameCount,
		mobile = false,
		columns = false,
		addButtonPlace = "under the video",
		selectedMarkerIds = $bindable([]),
		exportName = "",
		location = null,
		videoSource,
		readOnly = false,
	}: Props = $props();
	let updateMarkerComponent: UpdateMarker | null = null;
	let exportModal = $state<ExportMarkersModal>();

	// On a share link: guests see their own markers and the shared ones, and have no categories
	const getShare = useShare();
	const markerHistory = useMarkerHistory();
	/** Marker changes ⌘Z must wait for: it takes back the newest step */
	const tracked = <T,>(promise: Promise<T>) => markerHistory?.track(promise) ?? promise;
	const share = $derived(getShare());
	const shareToken = $derived(share?.token);

	const currentExportId = $derived(exportId);
	// Team only: the share page has no project in its URL, and guests don't pick categories
	const projectId = $derived(page.params.project ?? "");

	let markers = $derived(await getMarkers(markersKey(currentExportId, shareToken)));

	// Where M puts the next marker: the in/out range, or the playhead
	let nextRange = $derived(rangeFromMarks(inOut, currentFrame));
	// Pressing M again selects the user's marker instead of adding the same one twice
	let existingAtNext = $derived(ownMarkerAt(markers, nextRange));
	const timeline = $derived({ startFrameIndex: startFrame, durationFrameCount: frameCount });

	let categories = $derived(share ? [] : await getCategories(projectId));
	let sortDirection: "asc" | "desc" = $state("asc");
	let sortField: SortField = $state("timecode");

	/** A column heading: sorts by it, or the other way round when it sorts by it already */
	function sortBy(field: SortField) {
		if (sortField === field) sortDirection = sortDirection === "asc" ? "desc" : "asc";
		else {
			sortField = field;
			sortDirection = "asc";
		}
	}

	const sortMarkers = <T extends (typeof markers)[number]>(list: T[]) =>
		sortMarkersBy(list, sortField, sortDirection);
	const deletable = $derived(
		markers.filter((m) => selectedMarkerIds.includes(m.id)).every((m) => m.canDelete),
	);

	let search = $state("");

	// Closed (done) markers are hidden unless the archive button shows them
	let resolvedCount = $derived(markers.filter((m) => m.resolvedAt).length);
	let shownMarkers = $derived(
		markerFilter.showResolved ? markers : markers.filter((m) => !m.resolvedAt),
	);

	// Team: only what the guests see, when asked for
	const sharedOnly = $derived(!share && markerFilter.sharedOnly);
	let sharedCount = $derived(markers.filter((m) => m.shared).length);

	// Team: the categories filtered for in this project, only ones that still exist
	let activeCategoryIds = $derived(markerFilter.categoryIds(projectId || undefined, categories));

	// Markers currently rendered in the list, in display order: closed, category filter AND search
	let visibleMarkers = $derived(
		sortMarkers(
			filterMarkers(shownMarkers, activeCategoryIds, search).filter((m) => !sharedOnly || m.shared),
		),
	);

	let hasActiveFilters = $derived(
		activeCategoryIds.length > 0 || sharedOnly || search.trim() !== "",
	);
	// Team: the bar under the header picks the filters (shared with guests, categories) and shows
	// the active ones
	let showFilterBar = $derived(!share && (categories.length > 0 || sharedCount > 0 || sharedOnly));

	function clearAllFilters() {
		if (projectId) markerFilter.clear(projectId);
		if (markerFilter.sharedOnly) markerFilter.toggleSharedOnly();
		search = "";
	}

	// The editor is only shown while exactly one marker is selected
	let selectedMarkerId = $derived(selectedMarkerIds.length === 1 ? selectedMarkerIds[0] : null);
	let selectedMarker = $derived(markers.find((marker) => marker.id === selectedMarkerId));

	// Two or more: the batch panel instead (team only, guests have nothing to batch but deleting)
	let selectedMarkers = $derived(markers.filter((marker) => selectedMarkerIds.includes(marker.id)));
	let hiddenSelectedCount = $derived(
		selectedMarkers.filter((marker) => !visibleMarkers.some((v) => v.id === marker.id)).length,
	);
	let showBatch = $derived(selectedMarkers.length > 1 && !mobile && !share);

	// Phones: the marker open in the modal
	let editingMarkerId = $state<string | null>(null);
	let editingMarker = $derived(markers.find((marker) => marker.id === editingMarkerId));

	// The neighbors the modal shows as cards while swiping; none at the ends of the list
	let editingIndex = $derived(visibleMarkers.findIndex((marker) => marker.id === editingMarkerId));
	let previousMarker = $derived(editingIndex > 0 ? visibleMarkers[editingIndex - 1] : undefined);
	let nextMarker = $derived(editingIndex !== -1 ? visibleMarkers[editingIndex + 1] : undefined);

	function navigateEditingMarker(direction: -1 | 1) {
		const target = direction === 1 ? nextMarker : previousMarker;
		if (target) editingMarkerId = target.id;
	}

	// The response window replaces the editor for the marker being responded to
	let respondingMarkerId = $state<string | null>(null);
	let isResponding = $derived(
		respondingMarkerId !== null && respondingMarkerId === selectedMarkerId,
	);
	let responseMarkerComponent: ResponseMarker | null = null;

	$effect(() => {
		if (respondingMarkerId !== null && respondingMarkerId !== selectedMarkerId) {
			respondingMarkerId = null;
		}
	});

	async function respondTo(id: string) {
		selectedMarkerIds = [id];
		anchorMarkerId = id;
		respondingMarkerId = id;
		await tick();
		setTimeout(() => responseMarkerComponent?.focusInput(), 50);
	}

	// The editor below the list can be folded to a bar, to read markers without it; remembered.
	// A new marker opens it in type mode or during a guide (`unfoldedFor`, not remembered)
	const EDITOR_FOLDED_KEY = "MarkerEditorFolded";
	let editorFolded = $state(readFolded());
	let unfoldedFor = $state<string | null>(null);

	function readFolded() {
		try {
			return localStorage.getItem(EDITOR_FOLDED_KEY) === "true";
		} catch {
			return false;
		}
	}

	function setEditorFolded(folded: boolean) {
		editorFolded = folded;
		unfoldedFor = null;
		try {
			localStorage.setItem(EDITOR_FOLDED_KEY, String(folded));
		} catch {
			// private window / storage blocked: the choice just isn't remembered
		}
	}

	// A panel of its own, open or folded whether or not a marker is selected (then it says so).
	// Replying always shows its window: the reply button asked for it
	// The batch panel (several markers selected) shares it: open or folded together
	let panelOpen = $derived(
		!mobile &&
			!readOnly &&
			(!editorFolded || (!!selectedMarker && (unfoldedFor === selectedMarkerId || isResponding))),
	);
	let batchShown = $derived(showBatch && panelOpen);
	// Side by side the editor keeps its header (title, category dot, range, pointers, delete) in one
	// row: it breaks at about 435px, the rest is room for a two-digit pointer count. The list keeps
	// at least 280px; narrower, the editor goes below again
	const EDITOR_MIN_WIDTH = 480;
	const LIST_MIN_WIDTH = 280;
	let panelWidth = $state(0);
	const sideBySide = $derived(
		columns && !mobile && panelWidth >= EDITOR_MIN_WIDTH + LIST_MIN_WIDTH,
	);
	// Splitpanes sizes in percent: the editor's pixel minimum at the panel's current width
	const editorMinPercent = $derived(
		sideBySide && panelWidth > 0 ? (EDITOR_MIN_WIDTH / panelWidth) * 100 : 0,
	);
	const editorMaxPercent = $derived(
		sideBySide && panelWidth > 0 ? 100 - (LIST_MIN_WIDTH / panelWidth) * 100 : 70,
	);
	/** Editor pane sizes: side by side at least EDITOR_MIN_WIDTH, stacked as given */
	const editorPane = (stacked: { size: number; min: number }) =>
		sideBySide
			? {
					size: Math.min(Math.max(50, editorMinPercent), editorMaxPercent),
					min: editorMinPercent,
					max: editorMaxPercent,
				}
			: { size: stacked.size, min: stacked.min, max: 70 };
	let editorShown = $derived(!showBatch && panelOpen);

	function editorKeypress(event: KeyboardEvent) {
		if (event.key !== "e" && event.key !== "E") return;
		if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
		if (isTypingTarget(event) || isInsideOverlay(event)) return;
		if (mobile || readOnly) return;
		event.preventDefault();
		setEditorFolded(panelOpen);
	}

	// Markers open on purpose only: a click on the selected one, their arrow, Expand All (to go
	// through them one by one) or the batch panel for the selected ones. Selecting alone keeps the
	// list short
	let allExpanded = $state(false);
	const openedIds = new SvelteSet<string>();
	const closedIds = new SvelteSet<string>();
	const isExpanded = (id: string) => !closedIds.has(id) && (allExpanded || openedIds.has(id));
	let anyVisibleExpanded = $derived(visibleMarkers.some((marker) => isExpanded(marker.id)));

	/** Like the batch panel's button: any open closes all, else all open */
	function toggleCollapseAllMarkers() {
		// Read before clearing: clearing changes what's open, and so this
		const expand = !anyVisibleExpanded;
		openedIds.clear();
		closedIds.clear();
		allExpanded = expand;
	}

	/** The batch panel's Expand / Collapse: only the selected markers */
	function setExpanded(ids: string[], expanded: boolean) {
		for (const id of ids) {
			(expanded ? openedIds : closedIds).add(id);
			(expanded ? closedIds : openedIds).delete(id);
		}
	}

	// Read-only there's no editor to show the selected marker: it opens in the list instead, with
	// its description, timecodes, pointers and conversation. Closing it again stays possible
	$effect(() => {
		const id = selectedMarkerId;
		if (!readOnly || mobile || !id) return;
		untrack(() => setExpanded([id], true));
	});

	// Where the playhead is, highlighted in the list: ranges it is in, and the last marker it passed,
	// like a chapter until the next one starts. A point marker is one frame long, playing past it
	// would never show it. Only shown markers count, a hidden closed one doesn't take it
	let playingIds = $derived.by(() => {
		const passed = visibleMarkers.filter((m) => m.frame <= currentFrame);
		const chapterFrame = Math.max(...passed.map((m) => m.frame));
		return new Set(
			passed
				.filter((m) => m.frame === chapterFrame || currentFrame <= lastFrameOf(m))
				.map((m) => m.id),
		);
	});

	// The playhead as a thin line between the rows, after the last marker it passed: only when the
	// list is by time, otherwise the playing rows get its flag. END: below the last row
	const PLAYHEAD_END = "end";
	let playheadBefore = $derived.by(() => {
		if (sortField !== "timecode" || visibleMarkers.length === 0) return null;
		const next =
			sortDirection === "asc"
				? visibleMarkers.find((m) => m.frame > currentFrame)
				: visibleMarkers.find((m) => m.frame <= currentFrame);
		return next?.id ?? PLAYHEAD_END;
	});
	// The marker the line belongs to: the last one passed, above the line by time, below it newest
	// first. The line's flag is cut to half a triangle on its side, and the row has no flag of its
	// own. None before the first marker: the line keeps a whole triangle
	let playheadMarkerId = $derived.by(() => {
		if (playheadBefore === null) return null;
		if (sortDirection === "desc") return playheadBefore === PLAYHEAD_END ? null : playheadBefore;
		const index =
			playheadBefore === PLAYHEAD_END
				? visibleMarkers.length
				: visibleMarkers.findIndex((m) => m.id === playheadBefore);
		return visibleMarkers[index - 1]?.id ?? null;
	});

	// The list's columns: the picked ones that fit its width (the phone list has none)
	let listWidth = $state(0);
	let fittedColumns = $derived(
		fitMarkerColumns(listWidth, markerColumns.picked, { guest: !!share }),
	);
	// Measured on the content box, not with bind:clientWidth: that observes the border box, which a
	// classic scrollbar coming or going doesn't change, and the columns would keep the wider width
	$effect(() => {
		const element = listElement;
		if (!element) return;
		const observer = new ResizeObserver(() => (listWidth = element.clientWidth));
		observer.observe(element, { box: "content-box" });
		return () => observer.disconnect();
	});
	// Without the Timecode column (phones have none), the other playing rows keep a flag beside the
	// playhead line too: a range the playhead is in isn't always the row at the line
	let timecodeShown = $derived(
		!mobile && fittedColumns.shown.some((c) => c !== "title" && c.id === "timecode"),
	);

	// The list follows the playhead from marker to marker, unless the user scrolled it just now
	const FOLLOW_PAUSE_MS = 4000;
	let userScrolledAt = 0;
	const noteUserScroll = () => (userScrolledAt = Date.now());
	let chapterKey = $derived([...playingIds].sort().join(","));
	$effect(() => {
		const key = chapterKey;
		if (!key || !listElement || Date.now() - userScrolledAt < FOLLOW_PAUSE_MS) return;
		const first = key.split(",")[0]!;
		const handle = requestAnimationFrame(() => {
			listElement
				?.querySelector(`[data-marker-id="${CSS.escape(first)}"]`)
				?.scrollIntoView({ block: "nearest" });
		});
		return () => cancelAnimationFrame(handle);
	});

	// Bring the selected marker into view, e.g. a new one added with M further down the list
	let listElement: HTMLElement | null = $state(null);
	$effect(() => {
		const id = selectedMarkerId;
		if (!id || !listElement) return;
		// After the editor pane opened and the list got its new height
		const handle = requestAnimationFrame(() => {
			listElement
				?.querySelector(`[data-marker-id="${CSS.escape(id)}"]`)
				?.scrollIntoView({ block: "nearest" });
		});
		return () => cancelAnimationFrame(handle);
	});

	/** The editor's type mode: a new marker's title field gets the focus (set in UpdateMarker) */
	function typeMode() {
		try {
			return localStorage.getItem("UpdateMarkerFocused") === "true";
		} catch {
			return false;
		}
	}
	let creating = false;

	async function resolveDefaultCategory() {
		const categories = await getCategories(projectId);

		let categoryId = categories.find((c) => c.id === defaultCategory.id)?.id ?? categories[0]?.id;
		categoryId ??= (await createCategory({ name: "General", color: "#ffffff", projectId })).id;

		if (defaultCategory.id && defaultCategory.id !== categoryId) defaultCategory.set(categoryId);
		return { categoryId, categoryIds: new Set(categories.map((c) => c.id)) };
	}

	async function addMarkerAtPlayhead() {
		if (readOnly) return;
		if (existingAtNext) return existingAtNext;
		if (creating) return;
		creating = true;
		const range = nextRange;
		try {
			// Guests have no categories: the server puts their markers in the guest category
			const categoryId = share ? undefined : (await resolveDefaultCategory()).categoryId;
			const marker = await tracked(
				createMarker({
					exportId: currentExportId,
					name: "",
					description: "",
					categoryId,
					...range,
					shareToken,
				}),
			);
			// The in point was used up, like in the NLEs
			if (inOut.in !== null) onrangeused?.();
			return marker;
		} finally {
			creating = false;
		}
	}

	function deleteKeypress(event: KeyboardEvent) {
		if (!hasCommandKey(event) || (event.key !== "Backspace" && event.key !== "Delete")) return;
		if (isTypingTarget(event)) return;

		if (selectedMarkerIds.length > 1) {
			event.preventDefault();
			void deleteSelectedMarkers();
		} else if (selectedMarker && updateMarkerComponent && editorShown) {
			event.preventDefault();
			void updateMarkerComponent.remove();
		} else if (selectedMarker) {
			// The editor is folded away: delete it from the list
			event.preventDefault();
			void deleteSelectedMarkers();
		}
	}

	async function deleteSelectedMarkers() {
		if (!deletable) return;
		const ids = markers
			.filter((marker) => selectedMarkerIds.includes(marker.id))
			.map((marker) => marker.id);
		if (ids.length === 0) return;
		await tracked(deleteMarkers({ exportId: currentExportId, ids, shareToken }));
		selectedMarkerIds = [];
	}

	/** Closes markers as done, or opens them again; only the ones the user may */
	async function resolveMarkers(ids: string[], resolved: boolean) {
		const allowed = markers.filter((m) => ids.includes(m.id) && m.canResolve).map((m) => m.id);
		if (allowed.length === 0) return;
		try {
			const { count } = await tracked(
				setMarkersResolved({ exportId: currentExportId, ids: allowed, resolved, shareToken }),
			);
			if (!resolved || count === 0 || markerFilter.showResolved) return;
			// They vanish from the list: say where they went, and keep them out of the selection
			selectedMarkerIds = selectedMarkerIds.filter((id) => !allowed.includes(id));
			markerHistory?.announce(
				`${count === 1 ? "Marker" : `${count} markers`} closed · show them with the archive button`,
			);
		} catch (e) {
			alert(`Could not ${resolved ? "close" : "reopen"} markers: ${(e as Error).message}`);
		}
	}

	/** Shows markers to the guests of the share links, or stops it; only the ones the user may */
	async function shareMarkers(ids: string[], shared: boolean) {
		const allowed = markers.filter((m) => ids.includes(m.id) && m.canShare).map((m) => m.id);
		if (allowed.length === 0) return;
		try {
			const { count } = await tracked(
				setMarkersShared({ exportId: currentExportId, ids: allowed, shared }),
			);
			if (count === 0) return;
			markerHistory?.announce(
				shared
					? `${count === 1 ? "Marker" : `${count} markers`} shared · guests of the share links see ${count === 1 ? "it" : "them"} and can reply`
					: `${count === 1 ? "Marker" : `${count} markers`} no longer shared with guests`,
			);
		} catch (e) {
			alert(`Could not ${shared ? "share" : "stop sharing"} markers: ${(e as Error).message}`);
		}
	}

	function selectAllKeypress(event: KeyboardEvent) {
		if (!hasCommandKey(event) || event.altKey || event.shiftKey) return;
		if (event.key !== "a" && event.key !== "A") return;
		if (isTypingTarget(event) || visibleMarkers.length === 0) return;

		event.preventDefault();
		selectedMarkerIds = visibleMarkers.map((marker) => marker.id);
	}

	function escapeKeypress(event: KeyboardEvent) {
		// Escape in a dialog (the paste question) closes it, the cut stays
		if (event.key !== "Escape" || isTypingTarget(event) || isInsideOverlay(event)) return;
		// Cancels a pending cut first, the markers stay where they are
		if (cutIds.size > 0) {
			void clearMarkerClipboard({ shareToken });
			return;
		}
		selectedMarkerIds = [];
	}

	function copyOrCutKeypress(event: KeyboardEvent) {
		if (!hasCommandKey(event) || event.altKey || event.shiftKey) return;
		const key = event.key.toLowerCase();
		if (key !== "c" && key !== "x") return;
		if (selectedMarkerIds.length === 0 || isTypingTarget(event)) return;
		// Keep the native copy when the user selected text. A multi-selection of markers always wins,
		// because shift-clicking a range also extends the browser's text selection.
		if (selectedMarkerIds.length <= 1 && !window.getSelection()?.isCollapsed) return;

		// Guests copy only their own: the shared ones aren't theirs to paste
		const selected = markers.filter(
			(marker) => selectedMarkerIds.includes(marker.id) && (!share || marker.isOwn),
		);
		if (selected.length === 0) return;
		event.preventDefault();
		if (key === "x" && !deletable) return;

		void setMarkerClipboard({
			sourceExportId: currentExportId,
			markerIds: selected.map((m) => m.id),
			mode: key === "x" ? "cut" : "copy",
			shareToken,
		});
	}

	// On the server, so it reaches every window and device of the user: ⌘C here, ⌘V there
	const clipboardQuery = $derived(getMarkerClipboard(shareToken ?? ""));
	let clipboard = $derived(await clipboardQuery);
	// Markers cut with ⌘X on this export, shown faded until pasted
	let cutIds = $derived(
		new Set(
			clipboard?.mode === "cut" && clipboard.sourceExportId === currentExportId
				? clipboard.markerIds
				: [],
		),
	);

	// Another window may have copied or pasted meanwhile
	function reloadClipboard() {
		if (document.visibilityState === "visible") void clipboardQuery.refresh();
	}

	/** Guests have no categories to take a color from */
	const DEFAULT_SKETCH_COLOR = "#3B82F6";
	let pasting = false;
	let pasteQuestion = $state<PasteQuestion>();
	// The sketches in the paste questions show markers in the default category's color
	const pasteColor = $derived(
		categories.find((c) => c.id === defaultCategory.id)?.color ??
			categories[0]?.color ??
			DEFAULT_SKETCH_COLOR,
	);

	const fpsOf = (rate: FrameRate) => rate.fpsNumerator / rate.fpsDenominator;
	const markerCount = (count: number) => (count === 1 ? "1 marker" : `${count} markers`);

	async function pasteMarkers() {
		const pasted = clipboard;
		if (!pasted || pasting || readOnly) return;
		pasting = true;
		try {
			// Guests' markers go to the link's category
			const fallbackCategoryId = share ? undefined : (await resolveDefaultCategory()).categoryId;
			// The server asks what to do about frame rates and markers that don't fit, one at a time
			let choices: {
				frameRate?: PasteFrameRateChoice;
				outside?: PasteOutsideChoice;
				partial?: PastePartialChoice;
			} = {};
			for (;;) {
				// A cut empties the clipboard on the server
				const result = await tracked(
					pasteMarkersRemote({
						...pasted,
						targetExportId: currentExportId,
						anchorFrame: Math.max(0, currentFrame),
						fallbackCategoryId,
						...choices,
						shareToken,
					}),
				);
				if (result.status === "done") {
					// What became of the markers that didn't fit was the user's choice: nothing to report
					if (result.deleted > 0) {
						alert(`${markerCount(result.deleted)} no longer exist and were skipped.`);
					}
					return;
				}
				if (result.question === "frameRate") {
					const answer = await pasteQuestion?.askFrameRate({
						count: result.count,
						sourceFps: fpsOf(result.sourceFrameRate),
						targetFps: fpsOf(result.targetFrameRate),
					});
					if (!answer) return;
					choices = { ...choices, frameRate: answer };
					continue;
				}
				if (result.question === "partial") {
					const answer = await pasteQuestion?.askPartial({
						count: result.count,
						partialCount: result.partialCount,
						cut: pasted.mode === "cut",
					});
					if (!answer) return;
					choices = { ...choices, partial: answer };
					continue;
				}
				const answer = await pasteQuestion?.askOutside({
					count: result.count,
					outsideCount: result.outsideCount,
					cut: pasted.mode === "cut",
				});
				if (!answer) return;
				choices = { ...choices, outside: answer };
			}
		} catch (e) {
			alert(`Could not paste markers: ${(e as Error).message}`);
		} finally {
			pasting = false;
		}
	}

	function pasteKeypress(event: KeyboardEvent) {
		if (!hasCommandKey(event) || event.altKey || event.shiftKey) return;
		if (event.key !== "v" && event.key !== "V") return;
		if (isTypingTarget(event)) return;
		if (!clipboard || readOnly) return;

		event.preventDefault();
		void pasteMarkers();
	}

	// ⌘Z / ⌘⇧Z, and Ctrl+Y off Apple keyboards. In a text field it's the field's own undo.
	function undoKeypress(event: KeyboardEvent) {
		if (!markerHistory || !hasCommandKey(event) || event.altKey) return;
		if (isTypingTarget(event) || isInsideOverlay(event)) return;
		const key = event.key.toLowerCase();
		const redo = (key === "z" && event.shiftKey) || (key === "y" && !isApplePlatform());
		if (key !== "z" && !redo) return;
		event.preventDefault();
		if (event.repeat) return;
		void (redo ? markerHistory.redo() : markerHistory.undo());
	}

	function mKeypress(event: KeyboardEvent) {
		if (event.key !== "m" && event.key !== "M") return;
		if (readOnly) return;
		if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;

		if (isTypingTarget(event)) return;

		event.preventDefault();
		void addAndSelectMarker();
	}

	// Phones: the marker that opens in the editor instead of the view (one just added), and the
	// one whose title gets the cursor once the modal shows it
	let editFor = $state<string | null>(null);
	let focusTitleFor = $state<string | null>(null);

	async function addAndSelectMarker(withNote = false) {
		const marker = await addMarkerAtPlayhead();
		if (!marker) return;
		// a new one, or the user's own that is there already: the guides go on with it either way
		// (before, a marker left at the playhead by an earlier run kept them waiting)
		signalGuide("first-review", "add-marker");
		signalGuide("marker-ranges", "add-marker");
		selectedMarkerIds = [marker.id];
		// A folded editor opens for the new marker only to type its title right away (the type mode
		// of the editor), or for a guide that goes on in it (first-review's title, marker-ranges)
		const typing = typeMode();
		if (typing || guideState.running) unfoldedFor = marker.id;
		// Phones: a new marker opens straight in the modal's editor, ready for its title
		if (mobile) {
			editingMarkerId = marker.id;
			editFor = marker.id;
			if (withNote) focusTitleFor = marker.id;
			return;
		}
		if (typing) {
			// Wait for the markers list and UpdateMarker to render with the new marker
			await tick();
			setTimeout(() => updateMarkerComponent?.focusTitleInputField(), 50);
		}
	}
	export function createMarkerAtPlayhead() {
		return addAndSelectMarker();
	}
	/** Adds a marker and opens it with the cursor in its title, to write the note right away */
	export function createMarkerWithNote() {
		return addAndSelectMarker(true);
	}
	/** Only sets the marker: nothing is selected or opened, so the next one can follow at once */
	export function createQuickMarker() {
		return addMarkerAtPlayhead();
	}
	/** Phones: opens the marker in the modal, e.g. from the chip over the vertical video */
	export function openMarker(id: string) {
		if (mobile) editingMarkerId = id;
		else setSelectedMarkerId(id);
	}
	export function setSelectedMarkerId(id: string | null) {
		selectedMarkerIds = id ? [id] : [];
		// Like a click on the card: a shift-click next selects the range from here
		anchorMarkerId = id;
	}

	let anchorMarkerId: string | null = null;

	function selectRange(id: string) {
		const range = selectRangeOf(
			visibleMarkers.map((marker) => marker.id),
			anchorMarkerId,
			id,
		);
		selectedMarkerIds = range.selected;
		anchorMarkerId = range.anchor;
	}

	// A range that would run past the end stops there, instead of the server refusing it
	async function repositionMarker(marker: (typeof markers)[number], frame: number) {
		if (!Number.isInteger(frame) || frame < 0) return;
		const lastStart = startFrame + Math.max(frameCount, 1) - Math.max(marker.duration, 1);
		const saved = await saveRange(marker, {
			frame: Math.min(frame, lastStart),
			duration: marker.duration,
		});
		if (saved) signalGuide("marker-ranges", "timecode");
	}

	async function resizeMarker(marker: (typeof markers)[number], duration: number) {
		if (!Number.isInteger(duration) || duration < 0) return;
		await saveRange(marker, { frame: marker.frame, duration });
	}

	/** Whether there was a change to save */
	async function saveRange(marker: (typeof markers)[number], range: FrameRange) {
		if (range.frame === marker.frame && range.duration === marker.duration) return false;
		if (!isInTimeline(range, timeline)) return false;
		await tracked(
			updateMarker({
				id: marker.id,
				name: marker.name ?? "",
				description: marker.description ?? "",
				categoryId: marker.categoryId,
				...range,
				shareToken,
			}),
		);
		return true;
	}

	function toggleMarkerSelection(id: string) {
		anchorMarkerId = id;
		selectedMarkerIds = selectedMarkerIds.includes(id)
			? selectedMarkerIds.filter((selectedId) => selectedId !== id)
			: [...selectedMarkerIds, id];
	}
</script>

<!-- The playhead between two rows: a thin red line with a flag, no height of its own. The flag is
half a triangle on the side of the marker it belongs to, a whole one when there is none -->
{#snippet playheadLine()}
	<div class="pointer-events-none relative z-1 h-0" data-playhead-line aria-hidden="true">
		<div class="absolute inset-x-0 -top-px h-px bg-error/80"></div>
		{#if playheadMarkerId === null}
			<div
				class="absolute -top-1 left-0 border-y-4 border-l-[6px] border-y-transparent border-l-error"
			></div>
		{:else if sortDirection === "desc"}
			<div
				class="absolute -top-px left-0 border-b-[6px] border-l-[8px] border-b-transparent border-l-error"
			></div>
		{:else}
			<div
				class="absolute -top-1.5 left-0 border-t-[6px] border-l-[8px] border-t-transparent border-l-error"
			></div>
		{/if}
	</div>
{/snippet}

<div class="flex h-full min-h-0 flex-1 flex-col" bind:clientWidth={panelWidth}>
	<div
		class="flex max-w-full shrink-0 items-center justify-between px-2 {showFilterBar
			? 'mb-1'
			: 'mb-4'}"
	>
		<div class="flex min-w-0 flex-1 items-center gap-2">
			<h2 class="text-lg font-bold">Markers</h2>
			<input
				type="search"
				class="input min-w-0 flex-1 input-xs"
				placeholder="Search"
				aria-label="Search markers"
				bind:value={search}
			/>
			<!-- Phones: no column headings, the direction is a button of its own. Sorted by anything but
			the timecode, it says by what: the rows have no column that would show it -->
			{#if mobile}
				{@const sortLabel =
					sortField === "timecode" ? "" : SORT_FIELDS.find((f) => f.field === sortField)?.label}
				<button
					type="button"
					class="btn btn-ghost btn-sm {sortLabel ? 'gap-1 px-2 font-medium' : 'btn-square'}"
					title={sortDirection == "asc" ? "Sorted ascending" : "Sorted descending"}
					aria-label="Toggle sort direction"
					onclick={() => {
						sortDirection = sortDirection == "asc" ? "desc" : "asc";
					}}
				>
					{#if sortLabel}<span class="text-xs">{sortLabel}</span>{/if}
					{#if sortDirection == "asc"}
						<ChevronUp size={18} />
					{:else}
						<ChevronDown size={18} />
					{/if}
				</button>
			{/if}
			<!-- Only once something is closed: before that it would show and hide nothing -->
			{#if resolvedCount > 0}
				<button
					type="button"
					class="btn btn-square btn-ghost btn-sm {markerFilter.showResolved ? 'btn-active' : ''}"
					title={markerFilter.showResolved
						? `Hide closed markers (${resolvedCount})`
						: `Show closed markers (${resolvedCount})`}
					aria-label="Show closed markers ({resolvedCount})"
					aria-pressed={markerFilter.showResolved}
					onclick={() => markerFilter.toggleResolved()}
				>
					<!-- The count of what's hidden; once shown, the list itself says it -->
					<span class="indicator">
						{#if !markerFilter.showResolved}
							<span
								class="indicator-item badge h-3.5 min-w-3.5 px-1 badge-xs text-[10px] font-semibold tabular-nums badge-success"
								aria-hidden="true">{resolvedCount > 99 ? "99+" : resolvedCount}</span
							>
						{/if}
						<Archive size={18} />
					</span>
				</button>
			{/if}
		</div>
		<div
			class="dropdown dropdown-left"
			onfocusout={(event) => {
				// Collapse all submenus once focus leaves the dropdown
				const next = event.relatedTarget as Node | null;
				if (next && event.currentTarget.contains(next)) return;
				event.currentTarget.querySelectorAll("details").forEach((d) => (d.open = false));
			}}
		>
			<div tabindex="0" role="button" class="btn m-1 btn-circle btn-ghost">
				<Ellipsis class="h-6 w-6" />
			</div>
			<ul
				tabindex="-1"
				class="menu dropdown-content z-1 w-52 rounded-box bg-base-100 p-2 shadow-sm"
			>
				<!-- On the desktop the column headings and their menu sort -->
				{#if mobile}
					<li>
						<details>
							<summary>Sort by</summary>
							<ul>
								{#each SORT_FIELDS as { field, label } (field)}
									<li>
										<a
											class={sortField === field ? "menu-active" : ""}
											onclick={() => (sortField = field)}>{label}</a
										>
									</li>
								{/each}
							</ul>
						</details>
					</li>
				{/if}
				{#if visibleMarkers.length > 0 && !mobile}
					<li>
						<button
							type="button"
							onclick={(event) => {
								// Closes the dropdown, which stays open while it has the focus
								event.currentTarget.blur();
								toggleCollapseAllMarkers();
							}}>{anyVisibleExpanded ? "Collapse All" : "Expand All"}</button
						>
					</li>
				{/if}
				<li class:menu-disabled={markers.length === 0}>
					<button
						type="button"
						disabled={markers.length === 0}
						onclick={(event) => {
							// Closes the dropdown, which stays open while it has the focus
							event.currentTarget.blur();
							exportModal?.open();
						}}>Export…</button
					>
				</li>
			</ul>
		</div>
	</div>

	{#if showFilterBar}
		<MarkerFilterBar
			{categories}
			activeIds={activeCategoryIds}
			{sharedOnly}
			{sharedCount}
			filtered={hasActiveFilters}
			ontoggle={(id) => markerFilter.toggle(projectId, id)}
			onclearcategories={() => markerFilter.clear(projectId)}
			ontoggleshared={() => markerFilter.toggleSharedOnly()}
			onclear={clearAllFilters}
		/>
	{/if}

	<!-- Side by side the folded editor is a strip on the right, where the open one sits -->
	<div class="flex min-h-0 flex-1 {sideBySide ? 'flex-row' : 'flex-col'}">
		<Splitpanes theme="daisy-theme" horizontal={!sideBySide} class="min-h-0 min-w-0 flex-1">
			<Pane class="overflow-auto">
				<!-- The desktop list is a table: the headings on top, the rows in its columns. Phones keep
				their cards. --marker-columns and --marker-title-x line the rows up with the headings -->
				<div
					class="flex h-full min-h-0 flex-col"
					style:--marker-columns={markerGridTemplate(fittedColumns.shown)}
					style:--marker-title-x="{markerTitleOffset(fittedColumns.shown)}px"
				>
					<!-- Wheel and touch only note that the user scrolls (the follow pauses), they're no
					interaction of their own. The headings scroll in it, held on top: so they have the rows'
					width beside a scrollbar too (measured here, without it). isolate: their z-index only
					counts in here, menus of the page (the account menu) stay above them -->
					<!-- svelte-ignore a11y_no_static_element_interactions -->
					<div
						bind:this={listElement}
						class="isolate flex min-h-0 flex-1 flex-col overflow-y-auto *:shrink-0 {mobile
							? 'pb-1 [&>article:first-of-type_[data-divider]]:hidden'
							: 'scroll-pt-7 pb-1'}"
						onwheel={noteUserScroll}
						ontouchmove={noteUserScroll}
					>
						{#if !mobile && visibleMarkers.length > 0}
							<MarkerColumnHeader
								fitted={fittedColumns}
								{sortField}
								{sortDirection}
								onsort={sortBy}
								guest={!!share}
							/>
						{/if}
						{#each visibleMarkers as marker, index (marker.id)}
							{#if playheadBefore === marker.id}{@render playheadLine()}{/if}
							<Marker
								{marker}
								odd={index % 2 === 1}
								columns={fittedColumns.shown}
								size={markerColumns.sizeFor(!!share)}
								flag={(playheadBefore === null || !timecodeShown) &&
									playingIds.has(marker.id) &&
									marker.id !== playheadMarkerId}
								active={selectedMarkerIds.includes(marker.id)}
								cut={cutIds.has(marker.id)}
								playing={playingIds.has(marker.id)}
								expanded={isExpanded(marker.id)}
								selectedAlone={selectedMarkerId === marker.id}
								onchoose={() => {
									selectedMarkerIds = [marker.id];
									anchorMarkerId = marker.id;
								}}
								onexpand={(expanded) => setExpanded([marker.id], expanded)}
								onrange={() => selectRange(marker.id)}
								ontoggle={() => toggleMarkerSelection(marker.id)}
								onselect={(frame) => {
									onseek(frame);
									signalGuide("first-review", "jump");
								}}
								onreposition={(frame) => repositionMarker(marker, frame)}
								onresize={(duration) => resizeMarker(marker, duration)}
								onrespond={() => respondTo(marker.id)}
								onresolve={() => resolveMarkers([marker.id], !marker.resolvedAt)}
								onshare={() => shareMarkers([marker.id], !marker.shared)}
								{mobile}
								onedit={() => (editingMarkerId = marker.id)}
								showPointers={readOnly && !mobile}
								{frameRate}
								{startFrame}
								{frameCount}
							/>
						{/each}
						{#if playheadBefore === PLAYHEAD_END}{@render playheadLine()}{/if}

						{#if markers.length === 0}
							<div class="flex flex-col items-start gap-2 p-4">
								<!-- Touch screens have no keyboard: only the button there -->
								<p class="text-base-content/70">
									No markers yet.
									{#if !readOnly}
										<span class="pointer-coarse:hidden">
											Press <kbd class="kbd kbd-sm">M</kbd> or click
										</span>
										<span class="pointer-fine:hidden">Tap</span>
										<DiamondPlus class="inline size-3.5" />
										{addButtonPlace} to add one.
									{/if}
								</p>
							</div>
						{:else if shownMarkers.length === 0}
							<div class="flex flex-col items-start gap-2 p-4">
								<p class="text-base-content/70">
									{resolvedCount === 1
										? "The only marker is closed."
										: `All ${resolvedCount} markers are closed.`}
								</p>
								<button
									type="button"
									class="btn btn-sm"
									onclick={() => markerFilter.toggleResolved()}
								>
									<Archive size={16} /> Show closed markers
								</button>
							</div>
						{:else if visibleMarkers.length === 0 && hasActiveFilters}
							<div class="flex flex-col items-start gap-2 p-4">
								<p class="text-base-content/70">No markers match the active filters.</p>
								<button type="button" class="btn btn-sm" onclick={clearAllFilters}>
									Clear all filters
								</button>
							</div>
						{/if}
					</div>
				</div>
			</Pane>
			<!-- Default heights fit their content, the list keeps the rest; dragging still resizes -->
			{#if batchShown}
				{@const pane = editorPane({ size: 40, min: 25 })}
				<Pane size={pane.size} minSize={pane.min} maxSize={pane.max} class="overflow-auto">
					<div class="h-full shrink-0 pb-10">
						<BatchUpdateMarkers
							markers={selectedMarkers}
							hiddenCount={hiddenSelectedCount}
							{projectId}
							{startFrame}
							{frameRate}
							{frameCount}
							ondelete={deleteSelectedMarkers}
							onresolve={(resolved) => resolveMarkers(selectedMarkerIds, resolved)}
							onshare={(shared) => shareMarkers(selectedMarkerIds, shared)}
							expanded={selectedMarkers.some((m) => isExpanded(m.id))}
							onexpand={(expanded) => setExpanded(selectedMarkerIds, expanded)}
							oncollapse={() => setEditorFolded(true)}
							foldsSideways={sideBySide}
							onclose={() => (selectedMarkerIds = [])}
						/>
					</div>
				</Pane>
			{:else if editorShown && selectedMarkerIds.length === 0}
				{@const pane = editorPane({ size: 20, min: 15 })}
				<Pane size={pane.size} minSize={pane.min} maxSize={pane.max} class="overflow-auto">
					<section
						class="card mx-1 h-full border border-base-300 bg-base-200 shadow-sm"
						aria-label="Marker editor"
					>
						<div class="card-body gap-2 p-4">
							<h2 class="card-title gap-1 text-base whitespace-nowrap">
								<button
									type="button"
									class="btn -ml-2 h-auto min-h-0 gap-1 btn-ghost px-1.5 py-1 text-base font-semibold btn-sm"
									title="Fold the editor away (E)"
									aria-expanded="true"
									onclick={() => setEditorFolded(true)}
								>
									{#if sideBySide}<ChevronRight size={18} />{:else}<ChevronDown size={18} />{/if}
									No marker selected
								</button>
							</h2>
							<p class="text-sm text-base-content/60">
								Select a marker in the list to edit it, or add one with
								<kbd class="kbd kbd-sm">M</kbd>.
							</p>
						</div>
					</section>
				</Pane>
			{:else if selectedMarker && editorShown}
				{@const pane = editorPane({ size: 35, min: 25 })}
				<Pane size={pane.size} minSize={pane.min} maxSize={pane.max} class="overflow-auto">
					<div class="h-full shrink-0 pb-10">
						<!-- After an undo or redo the editor starts over, or its next autosave would overwrite it -->
						{#key `${selectedMarker.id}:${markerHistory?.revision ?? 0}`}
							{#if isResponding}
								<ResponseMarker
									bind:this={responseMarkerComponent}
									marker={selectedMarker}
									onclose={() => (respondingMarkerId = null)}
								/>
							{:else}
								<UpdateMarker
									bind:this={updateMarkerComponent}
									marker={selectedMarker}
									onclose={() => (selectedMarkerIds = [])}
									oncollapse={() => setEditorFolded(true)}
									foldsSideways={sideBySide}
									{startFrame}
									{frameRate}
									{frameCount}
								/>
							{/if}
						{/key}
					</div>
				</Pane>
			{/if}
		</Splitpanes>
		<!-- Guests have no batch panel: with several markers selected there's nothing to fold -->
		{#if !mobile && !readOnly && !panelOpen && (showBatch || selectedMarkerIds.length <= 1)}
			<!-- The folded editor: a selected marker stays selected and open in the list. Its category's
		stripe, as on its card, shows the bar follows the selection -->
			{@const title = showBatch
				? `${selectedMarkers.length} markers selected`
				: !selectedMarker
					? "Marker editor"
					: selectedMarker.canUpdate
						? "Edit marker"
						: "Marker details"}
			{@const detail = showBatch ? "" : selectedMarker ? selectedMarker.name : "No marker selected"}
			{#if sideBySide}
				<!-- A card like the open editor, so it reads as the editor folded away: its icon and the
				selected marker's color, no turned text. The words are in the tooltip -->
				<button
					type="button"
					class="my-1 mr-1 ml-2 flex w-9 shrink-0 flex-col items-center gap-3 rounded-box border border-base-content/15 bg-base-200 py-3 shadow-sm transition-colors hover:border-primary/60 hover:bg-base-300"
					title={detail ? `${title}: ${detail} (E)` : `${title} (E)`}
					aria-label={detail ? `Open the editor, ${title}: ${detail}` : `Open the editor, ${title}`}
					aria-expanded="false"
					onclick={() => setEditorFolded(false)}
				>
					<ChevronLeft size={18} class="shrink-0" />
					{#if showBatch}
						<span class="flex flex-col items-center gap-0.5">
							<Layers size={16} />
							<span class="text-xs font-semibold tabular-nums">{selectedMarkers.length}</span>
						</span>
					{:else if selectedMarker}
						{#if selectedMarker.canUpdate}<SquarePen size={16} />{:else}<Eye size={16} />{/if}
						<span
							class="size-3 shrink-0 rounded-full"
							style:background-color={selectedMarker.category.color}
							aria-hidden="true"
						></span>
					{:else}
						<SquarePen size={16} class="opacity-40" />
					{/if}
				</button>
			{:else}
				<button
					type="button"
					class="mx-1 mt-2 flex shrink-0 items-center gap-2 rounded-box border border-base-300 bg-base-200 px-3 py-2 text-left text-sm transition-[border-color] hover:border-primary/60 {selectedMarker
						? 'border-l-4'
						: ''}"
					style:border-left-color={selectedMarker?.category.color}
					title="Open the editor (E)"
					aria-expanded="false"
					onclick={() => setEditorFolded(false)}
				>
					<!-- The arrow where the open editor has its fold arrow, so it flips in place -->
					<ChevronUp size={18} class="shrink-0" />
					<span class="shrink-0 font-semibold">{title}</span>
					<span class="min-w-0 flex-1 truncate text-base-content/60">{detail}</span>
				</button>
			{/if}
		{/if}
	</div>
</div>

<ExportMarkersModal
	bind:this={exportModal}
	{markers}
	panelMarkers={visibleMarkers}
	selectedIds={selectedMarkerIds}
	exportName={exportName || "Markers"}
	{location}
	{frameRate}
	{startFrame}
	{frameCount}
	{videoSource}
/>

{#if mobile}
	<MobileMarkerModal
		marker={editingMarker}
		previous={previousMarker}
		next={nextMarker}
		{currentFrame}
		{frameCount}
		{startFrame}
		{frameRate}
		onnavigate={navigateEditingMarker}
		onresolve={(marker) => resolveMarkers([marker.id], !marker.resolvedAt)}
		onshare={(marker) => shareMarkers([marker.id], !marker.shared)}
		onclose={() => (editingMarkerId = null)}
		editOf={editFor}
		onediting={() => (editFor = null)}
		focusTitleOf={focusTitleFor}
		onfocused={() => (focusTitleFor = null)}
	/>
{/if}

<PasteQuestion bind:this={pasteQuestion} color={pasteColor} />

<svelte:document on:visibilitychange={reloadClipboard} />
<svelte:window
	on:focus={reloadClipboard}
	on:keydown={undoKeypress}
	on:keydown={mKeypress}
	on:keydown={editorKeypress}
	on:keydown={deleteKeypress}
	on:keydown={escapeKeypress}
	on:keydown={copyOrCutKeypress}
	on:keydown={pasteKeypress}
	on:keydown={selectAllKeypress}
/>
