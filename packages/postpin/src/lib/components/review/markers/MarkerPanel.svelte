<script lang="ts">
	import { page } from "$app/state";
	import { tick } from "svelte";
	import RouteOff from "@lucide/svelte/icons/route-off";
	import Archive from "@lucide/svelte/icons/archive";
	import Pencil from "@lucide/svelte/icons/pencil";
	import {
		hasCommandKey,
		isApplePlatform,
		isInsideOverlay,
		isTypingTarget,
	} from "#lib/keyboard.ts";
	import Marker from "./Marker.svelte";
	import UpdateMarker from "./UpdateMarker.svelte";
	import ResponseMarker from "./ResponseMarker.svelte";
	import MobileMarkerModal from "./MobileMarkerModal.svelte";
	import ExportMarkersModal from "./export/ExportMarkersModal.svelte";
	import type { VideoSource } from "../VideoPlayer.svelte";
	import CategoryBadge from "../../categories/CategoryBadge.svelte";
	import { markerFilter } from "./marker-filter.svelte.ts";
	import { defaultCategory } from "./default-category.svelte.ts";
	import {
		filterMarkers,
		ownMarkerAt,
		selectRange as selectRangeOf,
		sortMarkers as sortMarkersBy,
		type SortField,
	} from "./marker-list.ts";
	import Ellipsis from "@lucide/svelte/icons/ellipsis";
	import { Pane, Splitpanes } from "svelte-splitpanes";
	import { useShare } from "../share-context.ts";
	import { markersKey } from "./marker-scope.ts";
	import DiamondPlus from "@lucide/svelte/icons/diamond-plus";
	import { signalGuide } from "../../guides/guide-signals.svelte.ts";
	import {
		getMarkers,
		getCategories,
		createMarker,
		pasteMarkers as pasteMarkersRemote,
		updateMarker,
		deleteMarkers,
		setMarkersResolved,
		createCategory,
		getMarkerClipboard,
		setMarkerClipboard,
		clearMarkerClipboard,
	} from "./markers.remote.ts";
	import { useMarkerHistory } from "./marker-history.svelte.ts";
	import BatchUpdateMarkers from "./BatchUpdateMarkers.svelte";
	import type { FrameRate } from "@postpin-io/shared/types/TimelineSnapshot";
	import ChevronUp from "@lucide/svelte/icons/chevron-up";
	import ChevronDown from "@lucide/svelte/icons/chevron-down";
	import { isInTimeline, lastFrameOf, type FrameRange } from "@postpin-io/shared/logic/ranges";
	import { rangeFromMarks, type InOut } from "../timeline-view.ts";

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
		/** The review shows the selected markers' pointers on the picture */
		selectedMarkerIds?: string[];
		/** For the marker export: its heading and file name */
		exportName?: string;
		/** Organization, project and timeline names for the marker export; null for guests */
		location?: { organization: string; project: string; timeline: string } | null;
		/** What the review plays: the marker export grabs its thumbnails from it */
		videoSource?: VideoSource;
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
		selectedMarkerIds = $bindable([]),
		exportName = "",
		location = null,
		videoSource,
	}: Props = $props();
	let updateMarkerComponent: UpdateMarker | null = null;
	let exportModal = $state<ExportMarkersModal>();

	// On a share link: guests see only their own markers and have no categories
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
	// Markers under the playhead (ranges it is in, points it sits on), highlighted in the list
	let playingIds = $derived(
		new Set(
			markers
				.filter((m) => m.frame <= currentFrame && currentFrame <= lastFrameOf(m))
				.map((m) => m.id),
		),
	);
	const timeline = $derived({ startFrameIndex: startFrame, durationFrameCount: frameCount });

	let categories = $derived(share ? [] : await getCategories(projectId));
	let categorySearch = $state("");
	let filteredCategories = $derived(
		categories.filter((c) => c.name.toLowerCase().includes(categorySearch.trim().toLowerCase())),
	);
	const sortFields: { value: SortField; label: string }[] = [
		{ value: "updatedAt", label: "Updated at" },
		{ value: "createdAt", label: "Created at" },
		{ value: "user", label: "User" },
		{ value: "timecode", label: "Timecode" },
	];

	let sortDirection: "asc" | "desc" = $state("asc");
	let sortField: SortField = $state("timecode");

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

	// Markers currently rendered in the list, in display order: closed, category filter AND search
	let visibleMarkers = $derived(
		sortMarkers(filterMarkers(shownMarkers, markerFilter.categoryIds, search)),
	);

	let hasActiveFilters = $derived(markerFilter.categoryIds.length > 0 || search.trim() !== "");

	function clearAllFilters() {
		markerFilter.clear();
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

	let isUpdateMarkerFocused = $state(false);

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
	// A new marker opens it anyway, it wants its title (`unfoldedFor`, not remembered)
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
	let editorShown = $derived(
		!mobile &&
			!showBatch &&
			(!editorFolded || (!!selectedMarker && (unfoldedFor === selectedMarkerId || isResponding))),
	);

	function editorKeypress(event: KeyboardEvent) {
		if (event.key !== "e" && event.key !== "E") return;
		if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
		if (isTypingTarget(event) || isInsideOverlay(event)) return;
		if (mobile || showBatch) return;
		event.preventDefault();
		setEditorFolded(editorShown);
	}

	// The selected marker is open. Expand All opens all of them, to go through them one by one;
	// Collapse All closes all, the selected one too until another one is selected
	let allExpanded = $state(false);
	let collapsedId = $state<string | null>(null);
	const isExpanded = (id: string) => allExpanded || (id === selectedMarkerId && id !== collapsedId);
	let anyVisibleExpanded = $derived(visibleMarkers.some((marker) => isExpanded(marker.id)));

	function toggleCollapseAllMarkers() {
		if (anyVisibleExpanded) {
			allExpanded = false;
			collapsedId = selectedMarkerId;
		} else {
			allExpanded = true;
			collapsedId = null;
		}
	}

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

	$effect(() => {
		localStorage.setItem("UpdateMarkerFocused", isUpdateMarkerFocused ? "true" : "false");
	});
	let creating = false;

	async function resolveDefaultCategory() {
		const categories = await getCategories(projectId);

		let categoryId = categories.find((c) => c.id === defaultCategory.id)?.id ?? categories[0]?.id;
		categoryId ??= (await createCategory({ name: "General", color: "#ffffff", projectId })).id;

		if (defaultCategory.id && defaultCategory.id !== categoryId) defaultCategory.set(categoryId);
		return { categoryId, categoryIds: new Set(categories.map((c) => c.id)) };
	}

	async function addMarkerAtPlayhead() {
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

	function selectAllKeypress(event: KeyboardEvent) {
		if (!hasCommandKey(event) || event.altKey || event.shiftKey) return;
		if (event.key !== "a" && event.key !== "A") return;
		if (isTypingTarget(event) || visibleMarkers.length === 0) return;

		event.preventDefault();
		selectedMarkerIds = visibleMarkers.map((marker) => marker.id);
	}

	function escapeKeypress(event: KeyboardEvent) {
		if (event.key !== "Escape" || isTypingTarget(event)) return;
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

		const selected = markers.filter((marker) => selectedMarkerIds.includes(marker.id));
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

	let pasting = false;

	async function pasteMarkers() {
		const pasted = clipboard;
		if (!pasted || pasting) return;
		pasting = true;
		try {
			// Guests' markers go to the link's category
			const fallbackCategoryId = share ? undefined : (await resolveDefaultCategory()).categoryId;
			// A cut empties the clipboard on the server
			const { skipped } = await tracked(
				pasteMarkersRemote({
					...pasted,
					targetExportId: currentExportId,
					anchorFrame: Math.max(0, currentFrame),
					fallbackCategoryId,
					shareToken,
				}),
			);
			if (skipped > 0) alert(`${skipped} marker(s) no longer exist and were skipped.`);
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
		if (!clipboard) return;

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
		if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;

		if (isTypingTarget(event)) return;

		event.preventDefault();
		void addAndSelectMarker();
	}

	async function addAndSelectMarker() {
		const marker = await addMarkerAtPlayhead();
		if (!marker) return;
		// a new one, or the user's own that is there already: the guides go on with it either way
		// (before, a marker left at the playhead by an earlier run kept them waiting)
		signalGuide("first-review", "add-marker");
		signalGuide("marker-ranges", "add-marker");
		selectedMarkerIds = [marker.id];
		unfoldedFor = marker.id;
		// Phones: a new marker opens straight in the modal, ready for its title
		if (mobile) {
			editingMarkerId = marker.id;
			return;
		}
		if (localStorage.getItem("UpdateMarkerFocused") === "true") {
			// Wait for the markers list and UpdateMarker to render with the new marker
			await tick();
			setTimeout(() => updateMarkerComponent?.focusTitleInputField(), 50);
		}
	}
	export function createMarkerAtPlayhead() {
		return addAndSelectMarker();
	}
	/** Only sets the marker: nothing is selected or opened, so the next one can follow at once */
	export function createQuickMarker() {
		return addMarkerAtPlayhead();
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

<div class="flex h-full min-h-0 flex-1 flex-col">
	<div class="mb-4 flex max-w-full shrink-0 items-center justify-between px-2">
		<div class="flex min-w-0 flex-1 items-center gap-2">
			<h2 class="text-lg font-bold">Markers</h2>
			<input
				type="search"
				class="input min-w-0 flex-1 input-xs"
				placeholder="Search"
				aria-label="Search markers"
				bind:value={search}
			/>
			<button
				type="button"
				class="btn btn-square btn-ghost btn-sm"
				title={sortDirection == "asc" ? "Sorted ascending" : "Sorted descending"}
				aria-label="Toggle sort direction"
				onclick={() => {
					sortDirection = sortDirection == "asc" ? "desc" : "asc";
				}}
			>
				{#if sortDirection == "asc"}
					<ChevronUp size={18} />
				{:else}
					<ChevronDown size={18} />
				{/if}
			</button>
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
			{#if hasActiveFilters}
				<button
					type="button"
					class="btn btn-square btn-ghost btn-sm"
					title="Clear all filters"
					aria-label="Clear all filters"
					onclick={clearAllFilters}
				>
					<RouteOff size={18} />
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
				{#if !share}
					<li>
						<details>
							<summary>Filter for Category</summary>
							<ul>
								<li class="p-0 menu-title">
									<input
										type="search"
										class="input w-full input-xs"
										placeholder="Search categories"
										bind:value={categorySearch}
									/>
								</li>
								<li>
									<a
										class={markerFilter.categoryIds.length === 0 ? "menu-active" : ""}
										onclick={() => markerFilter.clear()}>All</a
									>
								</li>
								{#each filteredCategories as category (category.id)}
									<li>
										<label class="flex cursor-pointer items-center gap-2">
											<input
												type="checkbox"
												class="checkbox checkbox-xs"
												checked={markerFilter.isActive(category.id)}
												onchange={() => markerFilter.toggle(category.id)}
											/>
											<CategoryBadge {category} class="badge-xs" />
										</label>
									</li>
								{/each}
							</ul>
						</details>
					</li>
				{/if}
				<li>
					<details>
						<summary>Sort by</summary>
						<ul>
							{#each sortFields as field (field.value)}
								<li>
									<a
										class={sortField === field.value ? "menu-active" : ""}
										onclick={() => (sortField = field.value)}>{field.label}</a
									>
								</li>
							{/each}
						</ul>
					</details>
				</li>
				{#if visibleMarkers.length > 0 && !mobile}
					<li>
						<button
							type="button"
							onclick={(event) => {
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

	<Splitpanes theme="daisy-theme" horizontal class="min-h-0 flex-1">
		<Pane class="overflow-auto">
			<!-- py-1: room for the selection ring of the first and last card -->
			<div
				bind:this={listElement}
				class="flex h-full min-h-0 flex-1 flex-col gap-2 overflow-y-auto py-1 *:shrink-0"
			>
				{#each visibleMarkers as marker (marker.id)}
					<Marker
						{marker}
						active={selectedMarkerIds.includes(marker.id)}
						cut={cutIds.has(marker.id)}
						playing={playingIds.has(marker.id)}
						expanded={isExpanded(marker.id)}
						onchoose={() => {
							selectedMarkerIds = [marker.id];
							anchorMarkerId = marker.id;
						}}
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
						{mobile}
						onedit={() => (editingMarkerId = marker.id)}
						{frameRate}
						{startFrame}
						{frameCount}
					/>
				{/each}

				{#if markers.length === 0}
					<div class="flex flex-col items-start gap-2 p-4">
						<!-- Touch screens have no keyboard: only the button there -->
						<p class="text-base-content/70">
							No markers yet.
							<span class="pointer-coarse:hidden">
								Press <kbd class="kbd kbd-sm">M</kbd> or click
							</span>
							<span class="pointer-fine:hidden">Tap</span>
							<DiamondPlus class="inline size-3.5" /> under the video to add one.
						</p>
					</div>
				{:else if shownMarkers.length === 0}
					<div class="flex flex-col items-start gap-2 p-4">
						<p class="text-base-content/70">
							{resolvedCount === 1
								? "The only marker is closed."
								: `All ${resolvedCount} markers are closed.`}
						</p>
						<button type="button" class="btn btn-sm" onclick={() => markerFilter.toggleResolved()}>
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
		</Pane>
		{#if showBatch}
			<Pane minSize={29} maxSize={70} class="overflow-auto">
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
						onclose={() => (selectedMarkerIds = [])}
					/>
				</div>
			</Pane>
		{:else if editorShown && !selectedMarker}
			<Pane minSize={29} maxSize={70} class="overflow-auto">
				<section
					class="card mx-1 h-full border border-base-300 bg-base-200 shadow-sm"
					aria-label="Marker editor"
				>
					<div class="card-body gap-2 p-4">
						<h2 class="card-title gap-1 text-base whitespace-nowrap">
							<button
								type="button"
								class="btn -ml-2 btn-square btn-ghost btn-sm"
								title="Fold the editor away (E)"
								aria-label="Fold the marker editor away"
								onclick={() => setEditorFolded(true)}
							>
								<ChevronDown size={18} />
							</button>
							No marker selected
						</h2>
						<p class="text-sm text-base-content/60">
							Select a marker in the list to edit it, or add one with
							<kbd class="kbd kbd-sm">M</kbd>.
						</p>
					</div>
				</section>
			</Pane>
		{:else if selectedMarker && editorShown}
			<Pane minSize={29} maxSize={70} class="overflow-auto">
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
	{#if !showBatch && !mobile && !editorShown}
		<!-- The folded editor: a selected marker stays selected and open in the list. Its category's
		stripe, as on its card, shows the bar follows the selection -->
		<button
			type="button"
			class="mx-1 mt-2 flex shrink-0 items-center gap-2 rounded-box border border-base-300 bg-base-200 px-3 py-2 text-left text-sm transition-[border-color] hover:border-primary/60 {selectedMarker
				? 'border-l-4'
				: ''}"
			style:border-left-color={selectedMarker?.category.color}
			title="Open the editor (E)"
			onclick={() => setEditorFolded(false)}
		>
			<Pencil size={14} class="shrink-0" />
			<span class="shrink-0 font-semibold">
				{!selectedMarker
					? "Marker editor"
					: selectedMarker.canUpdate
						? "Edit marker"
						: "Marker details"}
			</span>
			<span class="min-w-0 flex-1 truncate text-base-content/60">
				{selectedMarker ? selectedMarker.name : "No marker selected"}
			</span>
			<kbd class="kbd shrink-0 kbd-xs">E</kbd>
			<ChevronUp size={16} class="shrink-0" />
		</button>
	{/if}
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
		onclose={() => (editingMarkerId = null)}
	/>
{/if}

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
