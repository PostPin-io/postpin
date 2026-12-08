<script lang="ts">
	// The bar to seek along: on top of the menu bar, and over the picture in the vertical layout
	import Diamond from "@lucide/svelte/icons/diamond";
	import type { ThumbnailImage } from "#lib/components/review/export-view.ts";
	import {
		frameAtSeconds,
		secondsAtFrame,
		type FrameTiming,
	} from "@postpin-io/shared/logic/timecode";
	import { timecodeFormat } from "#lib/components/timecode/timecode-format.svelte.ts";
	import SpriteTile from "./SpriteTile.svelte";
	import { barPosition as positionOnBar, frameAtBarX, seekTileAt } from "./seek-previews.ts";

	let {
		markers,
		timing,
		durationFrames,
		currentTime = $bindable(0),
		paused = $bindable(true),
		showMarkers = true,
		thumbnails = [],
		variant = "bar",
		mobile = false,
	}: {
		markers: {
			id: string;
			frame: number;
			duration: number;
			category: { color: string };
			resolvedAt?: Date | string | null;
		}[];
		timing: FrameTiming;
		/** Length of the timeline; sizes the bar */
		durationFrames: number;
		currentTime?: number;
		paused?: boolean;
		/** The markers as diamonds on the bar; a tap close to one lands on it */
		showMarkers?: boolean;
		/**
		 * Seek sprites: the frame under the mouse is shown above the bar, and the frame under the
		 * finger while dragging
		 */
		thumbnails?: ThumbnailImage[];
		/** "overlay": thin and light over the picture, thicker while dragging */
		variant?: "bar" | "overlay";
		/** Finger-sized hit area */
		mobile?: boolean;
	} = $props();

	const frame = $derived(frameAtSeconds(currentTime, timing));

	const barTiming = $derived({ startFrameIndex: timing.startFrameIndex, durationFrames });
	const barPosition = (f: number) => positionOnBar(f, barTiming);
	const progress = $derived(barPosition(frame));

	let scrubbing = $state(false);
	let resumeAfterScrub = false;
	// The frame under the mouse; touch has no hover
	let hoverFrame = $state<number | null>(null);

	// Where a click at the pointer lands, so the preview shows exactly that frame
	function frameAtPointer(event: PointerEvent & { currentTarget: HTMLElement }) {
		const rect = event.currentTarget.getBoundingClientRect();
		return frameAtBarX(
			event.clientX - rect.left,
			rect.width,
			barTiming,
			showMarkers ? markers.map((marker) => marker.frame) : [],
		);
	}

	function startScrub(event: PointerEvent & { currentTarget: HTMLElement }) {
		if (event.button !== 0 || durationFrames <= 0) return;
		event.currentTarget.setPointerCapture(event.pointerId);
		scrubbing = true;
		resumeAfterScrub = !paused;
		paused = true;
		currentTime = secondsAtFrame(frameAtPointer(event), timing);
	}

	function movePointer(event: PointerEvent & { currentTarget: HTMLElement }) {
		if (durationFrames <= 0) return;
		const target = frameAtPointer(event);
		if (event.pointerType !== "touch") hoverFrame = target;
		if (scrubbing) currentTime = secondsAtFrame(target, timing);
	}

	function endScrub() {
		if (!scrubbing) return;
		scrubbing = false;
		if (resumeAfterScrub) paused = false;
	}

	const overlay = $derived(variant === "overlay");
	// Phones: the tile this high above the bar. Elsewhere 160x90 or 90x160: sprites rendered at
	// twice that are sharp on HiDPI screens, older ones show at their own size
	const MOBILE_PREVIEW_HEIGHT = 128;
	const PREVIEW_LONG_SIDE = 160;
	// Room for the timecode under a narrow (portrait) tile, or on its own while there are no sprites
	const MIN_PREVIEW_WIDTH = 96;
	const preview = $derived.by(() => {
		const shown = scrubbing ? frame : hoverFrame;
		if (shown === null) return undefined;
		const tile = seekTileAt(thumbnails, secondsAtFrame(shown, timing));
		const scale = !tile
			? 1
			: mobile
				? MOBILE_PREVIEW_HEIGHT / tile.height
				: PREVIEW_LONG_SIDE / Math.max(tile.width, tile.height);
		return {
			tile,
			scale,
			width: Math.max(tile ? tile.width * scale : 0, MIN_PREVIEW_WIDTH),
			position: barPosition(shown),
			label: timecodeFormat.position(shown, timing.frameRate, timing.startFrameIndex),
		};
	});
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
	class="relative w-full cursor-pointer touch-none {mobile ? 'py-3' : 'py-1'}"
	onpointerdown={startScrub}
	onpointermove={movePointer}
	onpointerup={endScrub}
	onpointercancel={endScrub}
	onpointerleave={() => (hoverFrame = null)}
>
	{#if preview}
		{@const { tile, scale } = preview}
		<!-- Kept inside the bar's width, so it doesn't leave the screen at either end -->
		<div
			class="pointer-events-none absolute bottom-full z-30 mb-2 flex flex-col items-center gap-1"
			style:width="{preview.width}px"
			style:left="clamp(0px, calc({preview.position * 100}% - {preview.width / 2}px), calc(100% - {preview.width}px))"
			aria-hidden="true"
		>
			{#if tile}
				<SpriteTile
					{tile}
					height={tile.height * scale}
					class="rounded-md border-2 border-white shadow-lg"
				/>
			{/if}
			<span
				class="rounded bg-black/75 px-1.5 py-0.5 font-mono text-xs whitespace-nowrap text-white tabular-nums"
			>
				{preview.label}
			</span>
		</div>
	{/if}
	<div
		class="relative w-full transition-[height] duration-150 {overlay
			? `rounded-full bg-white/30 ${scrubbing ? 'h-2' : 'h-1'}`
			: 'h-1 bg-base-content/20'}"
	>
		<div
			class="h-full {overlay ? 'rounded-full bg-white' : 'bg-primary'}"
			style:width="{progress * 100}%"
		></div>
		{#if showMarkers}
			{#each markers as marker (marker.id)}
				{#if marker.duration > 0}
					<span
						class="pointer-events-none absolute inset-y-0 {marker.resolvedAt ? 'opacity-40' : ''}"
						style:left="{((marker.frame - timing.startFrameIndex) / durationFrames) * 100}%"
						style:width="{(marker.duration / durationFrames) * 100}%"
						style:background-color="color-mix(in srgb, {marker.category.color} 60%, transparent)"
						aria-hidden="true"
					></span>
				{/if}
				<span
					class="pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 {marker.resolvedAt
						? 'opacity-40'
						: ''}"
					style:left="{barPosition(marker.frame) * 100}%"
					aria-hidden="true"
				>
					<Diamond
						class={overlay ? "size-3" : "size-2.5"}
						fill={marker.category.color}
						stroke="rgb(0 0 0 / 0.4)"
						strokeWidth={1.5}
					/>
				</span>
			{/each}
		{/if}
	</div>
</div>
