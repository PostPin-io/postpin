<script lang="ts">
	// The bar to seek along: on top of the menu bar, and over the picture in the vertical layout
	import Diamond from "@lucide/svelte/icons/diamond";
	import type { ThumbnailImage } from "@videojs/html";
	import {
		frameAtSeconds,
		secondsAtFrame,
		type FrameTiming,
	} from "@postpin-io/shared/logic/timecode";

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
		/** Seek sprites: the frame under the finger is shown above the bar while dragging */
		thumbnails?: ThumbnailImage[];
		/** "overlay": thin and light over the picture, thicker while dragging */
		variant?: "bar" | "overlay";
		/** Finger-sized hit area */
		mobile?: boolean;
	} = $props();

	const frame = $derived(frameAtSeconds(currentTime, timing));

	// Position of a frame on the bar, 0 to 1 (the middle of the frame)
	const barPosition = (f: number) =>
		Math.min(1, Math.max(0, (f - timing.startFrameIndex + 0.5) / durationFrames));
	const progress = $derived(barPosition(frame));

	// A tap this close to a marker lands on it: a diamond is hard to hit exactly with a finger
	const SNAP_PX = 8;

	let scrubbing = $state(false);
	let resumeAfterScrub = false;

	function scrubTo(event: PointerEvent & { currentTarget: HTMLElement }) {
		const rect = event.currentTarget.getBoundingClientRect();
		const x = event.clientX - rect.left;
		const fraction = Math.min(1, Math.max(0, x / rect.width));
		const offset = Math.min(durationFrames - 1, Math.floor(fraction * durationFrames));
		let target = timing.startFrameIndex + offset;

		if (showMarkers) {
			let nearest = SNAP_PX;
			for (const marker of markers) {
				const distance = Math.abs(barPosition(marker.frame) * rect.width - x);
				if (distance <= nearest) {
					nearest = distance;
					target = marker.frame;
				}
			}
		}
		currentTime = secondsAtFrame(target, timing);
	}

	function startScrub(event: PointerEvent & { currentTarget: HTMLElement }) {
		if (event.button !== 0 || durationFrames <= 0) return;
		event.currentTarget.setPointerCapture(event.pointerId);
		scrubbing = true;
		resumeAfterScrub = !paused;
		paused = true;
		scrubTo(event);
	}

	function moveScrub(event: PointerEvent & { currentTarget: HTMLElement }) {
		if (scrubbing) scrubTo(event);
	}

	function endScrub() {
		if (!scrubbing) return;
		scrubbing = false;
		if (resumeAfterScrub) paused = false;
	}

	const overlay = $derived(variant === "overlay");
	// The sprite tile of the frame under the finger, shown this high above the bar
	const PREVIEW_HEIGHT = 128;
	const preview = $derived.by(() => {
		if (!scrubbing) return undefined;
		const tile =
			thumbnails.find((t) => currentTime >= t.startTime && currentTime < (t.endTime ?? Infinity)) ??
			thumbnails.at(-1);
		if (!tile?.width || !tile.height) return undefined;
		return { ...tile, width: tile.width, height: tile.height };
	});
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
	class="relative w-full cursor-pointer touch-none {mobile ? 'py-3' : 'py-1'}"
	onpointerdown={startScrub}
	onpointermove={moveScrub}
	onpointerup={endScrub}
	onpointercancel={endScrub}
>
	{#if preview}
		{@const scale = PREVIEW_HEIGHT / preview.height}
		<!-- Kept inside the bar's width, so it doesn't leave the screen at either end -->
		<div
			class="pointer-events-none absolute bottom-full mb-2 overflow-hidden rounded-md border-2 border-white shadow-lg"
			style:width="{preview.width * scale}px"
			style:height="{PREVIEW_HEIGHT}px"
			style:left="clamp(0px, calc({progress * 100}% - {(preview.width * scale) / 2}px), calc(100% - {preview.width *
				scale}px))"
			aria-hidden="true"
		>
			<div
				class="relative origin-top-left overflow-hidden"
				style:width="{preview.width}px"
				style:height="{preview.height}px"
				style:transform="scale({scale})"
			>
				<img
					src={preview.url}
					alt=""
					class="absolute max-w-none"
					style:left="{-(preview.coords?.x ?? 0)}px"
					style:top="{-(preview.coords?.y ?? 0)}px"
				/>
			</div>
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
