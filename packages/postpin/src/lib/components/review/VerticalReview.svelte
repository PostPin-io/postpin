<script lang="ts">
	// Vertical video on a phone held upright: the picture fills the screen, the controls float over
	// it, and the markers are drawn up from the bottom as a sheet, like the comments of a
	// short-video app. The review's state stays in ExportReview; this is only the layout.
	import type { Snippet } from "svelte";
	import type { ThumbnailImage } from "#lib/components/review/export-view.ts";
	import DiamondPlus from "@lucide/svelte/icons/diamond-plus";
	import MessageSquareText from "@lucide/svelte/icons/message-square-text";
	import Maximize from "@lucide/svelte/icons/maximize";
	import Minimize from "@lucide/svelte/icons/minimize";
	import Play from "@lucide/svelte/icons/play";
	import Pause from "@lucide/svelte/icons/pause";
	import ScrubBar from "./player/ScrubBar.svelte";
	import NotebookPen from "@lucide/svelte/icons/notebook-pen";
	import { contrastColor } from "../categories/category-color.ts";
	import { markerAuthorName } from "./markers/marker-list.ts";
	import UserInitials from "#lib/components/user/UserInitials.svelte";
	import type { ReviewMarker } from "./markers/types.ts";
	import { markerAtPlayhead, settleSheet, sheetHeights, type SheetSnap } from "./vertical-view.ts";
	import { frameAtSeconds, type FrameTiming } from "@postpin-io/shared/logic/timecode";

	type ButtonSizes = { btnSize: string; iconSize: number; mobile: boolean };

	let {
		header,
		video,
		markerList,
		settings,
		status,
		markers,
		timing,
		durationFrames,
		currentTime = $bindable(0),
		paused = $bindable(true),
		thumbnails = [],
		playerAvailable = false,
		onCreateMarker,
		onCreateMarkerWithNote,
		markerColor,
		onOpenMarker,
		onFullscreen,
		fullscreenActive = false,
	}: {
		/** The page's header, laid over the top of the picture */
		header: Snippet;
		/** The player, filling the space above the sheet */
		video: Snippet;
		/** The marker panel in the sheet; none when this viewer has no markers (share links) */
		markerList?: Snippet;
		/** The playback settings button; gets the column's button size */
		settings?: Snippet<[ButtonSizes]>;
		/** E.g. the processing jobs, on top of the button column */
		status?: Snippet;
		/** The markers as listed (closed and filtered ones left out) */
		markers: ReviewMarker[];
		timing: FrameTiming;
		durationFrames: number;
		currentTime?: number;
		paused?: boolean;
		/** Seek sprites, shown above the scrub bar while dragging */
		thumbnails?: ThumbnailImage[];
		/** A video element is mounted: settings and fullscreen need one */
		playerAvailable?: boolean;
		/** Only sets a marker at the playhead, so the next can follow at once */
		onCreateMarker?: () => void;
		/** Sets a marker and opens it, the cursor in its title */
		onCreateMarkerWithNote?: () => void;
		/** The category new markers get: the add button wears its color */
		markerColor?: string;
		/** Opens a marker in the marker modal */
		onOpenMarker?: (id: string) => void;
		onFullscreen?: () => void;
		fullscreenActive?: boolean;
	} = $props();

	const frame = $derived(frameAtSeconds(currentTime, timing));
	const chipMarker = $derived(markerAtPlayhead(markers, frame));
	const openCount = $derived(markers.filter((m) => !m.resolvedAt).length);

	// ─── The sheet ───
	let areaHeight = $state(0);
	let headerHeight = $state(0);
	const heights = $derived(sheetHeights(areaHeight, headerHeight));
	let snap = $state<SheetSnap>("closed");
	/** The height under the finger while the sheet is dragged */
	let dragHeight = $state<number | null>(null);
	const sheetHeight = $derived(dragHeight ?? (markerList ? heights[snap] : 0));
	const sheetOpen = $derived(sheetHeight > 0);
	// What's left of the picture above a sheet drawn up this far is too small for the controls
	const CONTROLS_MIN_PICTURE = 200;
	const controlsShown = $derived(areaHeight - sheetHeight >= CONTROLS_MIN_PICTURE + headerHeight);

	let drag: {
		startY: number;
		startHeight: number;
		y: number;
		time: number;
		velocity: number;
	} | null = null;
	// A drag shorter than this is a tap on the handle
	const TAP_PX = 6;

	function startDrag(event: PointerEvent & { currentTarget: HTMLElement }) {
		if (event.button !== 0) return;
		event.currentTarget.setPointerCapture(event.pointerId);
		drag = {
			startY: event.clientY,
			startHeight: sheetHeight,
			y: event.clientY,
			time: event.timeStamp,
			velocity: 0,
		};
	}

	function moveDrag(event: PointerEvent) {
		if (!drag) return;
		if (dragHeight === null && Math.abs(event.clientY - drag.startY) < TAP_PX) return;
		const elapsed = event.timeStamp - drag.time;
		// Up is positive: the sheet grows
		if (elapsed > 0) drag.velocity = (drag.y - event.clientY) / elapsed;
		drag.y = event.clientY;
		drag.time = event.timeStamp;
		dragHeight = Math.min(
			heights.full,
			Math.max(0, drag.startHeight + (drag.startY - event.clientY)),
		);
	}

	function endDrag(event: PointerEvent) {
		if (!drag) return;
		// A finger that stopped before letting go isn't flinging any more
		const velocity = event.timeStamp - drag.time > 80 ? 0 : drag.velocity;
		if (dragHeight === null) snap = snap === "half" ? "full" : "half";
		else snap = settleSheet(dragHeight, velocity, heights);
		dragHeight = null;
		drag = null;
	}

	function toggleSheet() {
		snap = snap === "closed" ? "half" : "closed";
	}

	// ─── Controls fade while playing, until the screen is touched ───
	let awake = $state(true);
	let awakeTimer: ReturnType<typeof setTimeout> | undefined;
	function wake() {
		awake = true;
		clearTimeout(awakeTimer);
		awakeTimer = setTimeout(() => (awake = false), 2500);
	}
	$effect(() => {
		void paused;
		wake();
	});
	$effect(() => () => clearTimeout(awakeTimer));
	const dimmed = $derived(!paused && !awake);

	// Light buttons with a dark backing, so they read on any picture
	const sizes: ButtonSizes = {
		btnSize: "btn-lg rounded-full border-0 bg-black/30 text-white shadow-none backdrop-blur-sm",
		iconSize: 24,
		mobile: true,
	};

	// Both add buttons wear the color of the category new markers get
	const markerTint = $derived(markerColor ? "bg-(--marker-color)! text-(--marker-contrast)!" : "");

	function togglePlayback() {
		paused = !paused;
	}
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
	class="relative h-full w-full overflow-hidden bg-black text-white"
	bind:clientHeight={areaHeight}
	onpointerdown={wake}
	onpointermove={wake}
>
	<!-- The picture, above the sheet -->
	<div
		class="absolute inset-x-0 top-0 {dragHeight === null
			? 'transition-[height] duration-300 ease-out'
			: ''}"
		style:height="{Math.max(0, areaHeight - sheetHeight)}px"
	>
		{@render video()}

		{#if sheetOpen}
			<!-- Above the sheet a tap puts it away, as in the apps -->
			<button
				type="button"
				class="absolute inset-0 cursor-default"
				aria-label="Close markers"
				onclick={() => (snap = "closed")}
			></button>
		{/if}

		<!-- The controls along the bottom, faded while the video plays untouched -->
		<div
			class="pointer-events-none absolute inset-x-0 bottom-0 bg-linear-to-t from-black/60 via-black/25 to-transparent pt-16 transition-opacity duration-500"
			class:invisible={!controlsShown}
			style:opacity={dimmed ? 0.45 : 1}
		>
			{#if !sheetOpen}
				<div class="flex items-end gap-3 pr-2 pl-3">
					<!-- The marker at the playhead, like the caption of a post -->
					<div class="min-w-0 flex-1 pb-1">
						{#if chipMarker}
							{@const color = chipMarker.category.color}
							<button
								type="button"
								class="pointer-events-auto flex max-w-full items-center gap-2 rounded-full bg-black/40 py-1 pr-3 pl-1 text-left text-sm backdrop-blur-sm"
								title="Open marker"
								onclick={() => onOpenMarker?.(chipMarker.id)}
							>
								<span
									class="badge shrink-0 border-0 badge-sm font-medium"
									style:background-color={color}
									style:color={contrastColor(color)}>{chipMarker.category.name}</span
								>
								<span class="min-w-0 truncate font-medium">
									{chipMarker.name?.trim() || "Untitled marker"}
								</span>
								<UserInitials
									name={markerAuthorName(chipMarker)}
									hue={chipMarker.author?.hue}
									class="text-xs text-white/60"
								/>
							</button>
						{/if}
					</div>

					<!-- The actions where the apps have theirs: add marker where the like is, then one with a
					note, the markers where the comments are, the settings and fullscreen -->
					<div class="pointer-events-auto flex flex-col items-center gap-2 pb-1">
						{#if status}{@render status()}{/if}
						{#if onCreateMarker}
							<button
								type="button"
								class="btn btn-square {sizes.btnSize} {markerTint}"
								style:--marker-color={markerColor}
								style:--marker-contrast={markerColor ? contrastColor(markerColor) : undefined}
								title="Add marker at playhead"
								aria-label="Add marker at playhead"
								onclick={() => onCreateMarker()}
							>
								<DiamondPlus size={sizes.iconSize} />
							</button>
						{/if}
						{#if onCreateMarkerWithNote}
							<button
								type="button"
								class="btn btn-square {sizes.btnSize} {markerTint}"
								style:--marker-color={markerColor}
								style:--marker-contrast={markerColor ? contrastColor(markerColor) : undefined}
								title="Add marker with note"
								aria-label="Add marker with note"
								onclick={() => onCreateMarkerWithNote()}
							>
								<NotebookPen size={sizes.iconSize} />
							</button>
						{/if}
						{#if markerList}
							<button
								type="button"
								class="btn relative btn-square {sizes.btnSize}"
								title="Markers"
								aria-label="Markers, {openCount} open"
								onclick={toggleSheet}
							>
								<MessageSquareText size={sizes.iconSize} />
								{#if openCount > 0}
									<span
										class="absolute -top-1 -right-1 badge min-w-5 border-0 px-1 badge-xs font-semibold tabular-nums badge-primary"
										>{openCount > 99 ? "99+" : openCount}</span
									>
								{/if}
							</button>
						{/if}
						{#if playerAvailable && settings}{@render settings(sizes)}{/if}
						{#if playerAvailable && onFullscreen}
							<button
								type="button"
								class="btn btn-square {sizes.btnSize}"
								title={fullscreenActive ? "Exit Fullscreen" : "Fullscreen"}
								aria-label={fullscreenActive ? "Exit Fullscreen" : "Fullscreen"}
								onclick={() => onFullscreen()}
							>
								{#if fullscreenActive}<Minimize size={sizes.iconSize} />{:else}<Maximize
										size={sizes.iconSize}
									/>{/if}
							</button>
						{/if}
					</div>
				</div>
			{/if}

			{#if sheetOpen}
				<!-- A tap on the picture closes the sheet here, so playing needs a button -->
				<div class="pointer-events-auto px-2 pt-1">
					<button
						type="button"
						class="btn btn-square btn-ghost text-white btn-sm"
						aria-label={paused ? "Play" : "Pause"}
						onclick={togglePlayback}
					>
						{#if paused}<Play size={18} />{:else}<Pause size={18} />{/if}
					</button>
				</div>
			{/if}
			<div class="pointer-events-auto px-3 pb-[env(safe-area-inset-bottom)]">
				<ScrubBar
					{markers}
					{timing}
					{durationFrames}
					bind:currentTime
					bind:paused
					{thumbnails}
					variant="overlay"
					mobile
				/>
			</div>
		</div>
	</div>

	<!-- The header over the top of the picture, on a shade that keeps it readable -->
	<div
		class="pointer-events-none absolute inset-x-0 top-0 z-10 bg-linear-to-b from-black/60 to-transparent pt-[env(safe-area-inset-top)] pb-6"
		bind:clientHeight={headerHeight}
	>
		<div class="pointer-events-auto">{@render header()}</div>
	</div>

	{#if markerList}
		<!-- The markers, drawn up from the bottom. Always mounted: adding a marker needs the panel -->
		<section
			class="absolute inset-x-0 bottom-0 z-20 flex flex-col overflow-hidden rounded-t-2xl bg-base-100 text-base-content shadow-[0_-8px_24px_rgb(0_0_0/0.35)] {dragHeight ===
			null
				? 'transition-[height] duration-300 ease-out'
				: ''}"
			style:height="{sheetHeight}px"
			aria-label="Markers"
			inert={!sheetOpen}
		>
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div
				class="flex shrink-0 cursor-grab touch-none justify-center pt-2 pb-3"
				onpointerdown={startDrag}
				onpointermove={moveDrag}
				onpointerup={endDrag}
				onpointercancel={endDrag}
			>
				<span class="h-1.5 w-10 rounded-full bg-base-content/30" aria-hidden="true"></span>
			</div>
			<div class="flex min-h-0 flex-1 flex-col pb-[env(safe-area-inset-bottom)]">
				{@render markerList()}
			</div>
		</section>
	{/if}
</div>
