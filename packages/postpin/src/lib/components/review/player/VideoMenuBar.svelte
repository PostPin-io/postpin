<script lang="ts">
	import Play from "@lucide/svelte/icons/play";
	import Pause from "@lucide/svelte/icons/pause";
	import Maximize from "@lucide/svelte/icons/maximize";
	import Minimize from "@lucide/svelte/icons/minimize";
	import ArrowLeft from "@lucide/svelte/icons/arrow-left";
	import ArrowRight from "@lucide/svelte/icons/arrow-right";
	import LayoutGrid from "@lucide/svelte/icons/layout-grid";
	import Film from "@lucide/svelte/icons/film";
	import ChevronsDownUp from "@lucide/svelte/icons/chevrons-down-up";
	import ChevronsUpDown from "@lucide/svelte/icons/chevrons-up-down";
	import Timecode from "#lib/components/timecode/Timecode.svelte";
	import FoldVertical from "@lucide/svelte/icons/fold-vertical";
	import DiamondPlus from "@lucide/svelte/icons/diamond-plus";
	import PlaybackSettings from "./PlaybackSettings.svelte";
	import ScrubBar from "./ScrubBar.svelte";
	import Volume2 from "@lucide/svelte/icons/volume-2";
	import VolumeX from "@lucide/svelte/icons/volume-x";
	import type { SafeZone } from "../overlays/safe-zones.ts";
	import { contrastColor } from "#lib/components/categories/category-color.ts";
	import {
		nextPlaybackRate,
		nextTimelineMode,
		seekToMarker,
		type TimelineMode,
	} from "./video-player";
	import {
		frameAtSeconds,
		secondsAtFrame,
		type FrameTiming,
	} from "@postpin-io/shared/logic/timecode";
	import type { Snippet } from "svelte";
	import type { ThumbnailImage } from "#lib/components/review/export-view.ts";

	let {
		markers,
		timing,
		durationFrames,
		thumbnails = [],
		currentTime = $bindable(0),
		paused = $bindable(true),
		playbackRate = $bindable(1),
		quality = $bindable<number | "auto">("auto"),
		viewMode = $bindable<"shot-grid" | "timeline">("timeline"),
		timelineMode = $bindable<TimelineMode>("full"),
		safeZone = $bindable<SafeZone>("off"),
		safeZoneAvailable = false,
		safeZoneUnavailable,
		subtitleTracks = [],
		subtitleTrack = $bindable<string | null>(null),
		qualities = [],
		muted = false,
		volume = $bindable(1),
		volumeAvailable = false,
		playerAvailable = false,
		fullscreen = false,
		fullscreenActive = false,
		onToggleMute,
		onFullscreen,
		onCreateMarker,
		markerColor,
		timelineControls = true,
		timelineHidden = false,
		status,
		menu,
		mobile = false,
		mobileLandscape = false,
	}: {
		/** Drawn on the scrub bar when there is no timeline to show them */
		markers: {
			id: string;
			frame: number;
			duration: number;
			category: { color: string };
			resolvedAt?: Date | string | null;
		}[];
		timing: FrameTiming;
		/** Length of the timeline; sizes the scrub bar */
		durationFrames: number;
		/** Seek sprites: the frame under the pointer is shown above the scrub bar */
		thumbnails?: ThumbnailImage[];
		currentTime?: number;
		paused?: boolean;
		playbackRate?: number;
		quality?: number | "auto";
		viewMode?: "shot-grid" | "timeline";
		timelineMode?: TimelineMode;
		/** Platform UI drawn over a vertical video */
		safeZone?: SafeZone;
		/** Offers the safe-zone overlays in the settings: only for portrait pictures */
		safeZoneAvailable?: boolean;
		/** Why the overlays can't be picked, when it isn't a landscape picture */
		safeZoneUnavailable?: string;
		/** The export's subtitle tracks, picked in the settings */
		subtitleTracks?: { id: string; name: string }[];
		/** The subtitle track shown over the video, or none */
		subtitleTrack?: string | null;
		qualities?: number[];
		muted?: boolean;
		volume?: number;
		/** The volume is the local player's: a screening only shares mute */
		volumeAvailable?: boolean;
		/** Whether a video element is mounted; mute, quality and fullscreen need one */
		playerAvailable?: boolean;
		/** Fullscreen hides the buttons that would leave the video */
		fullscreen?: boolean;
		/** Whether the fullscreen button leaves fullscreen; differs from `fullscreen` while the phone is sideways */
		fullscreenActive?: boolean;
		onToggleMute?: () => void;
		/** Shows the fullscreen button */
		onFullscreen?: () => void;
		/** Shows the add-marker button */
		onCreateMarker?: () => void;
		/** Color of the add-marker button: the category new markers get */
		markerColor?: string;
		/** Timeline mode and shot-grid buttons; off when there is no timeline (share links) */
		timelineControls?: boolean;
		/** The user hid the timeline; its markers then go on the scrub bar */
		timelineHidden?: boolean;
		/** Shown first in the right-hand group, e.g. the processing jobs */
		status?: Snippet;
		/** The rarely needed actions on the export, next to the settings; gets the bar's button size */
		menu?: Snippet<[{ btnSize: string; iconSize: number; mobile: boolean }]>;
		mobile?: boolean;
		mobileLandscape?: boolean;
	} = $props();

	// Phones: finger-sized buttons (40px instead of 24px). Speed, previous/next marker and mute
	// are left out there, so everything fits in one row. Rarely used settings sit behind the gear
	// and the ⋯, so the bar only shows what is needed all the time
	const btnSize = $derived(mobile ? "btn-md" : "btn-xs");
	const iconSize = $derived(mobile ? 22 : 16);

	// Absolute timeline frame, like marker frames
	const frame = $derived(frameAtSeconds(currentTime, timing));

	function seekToAdjacentMarker(direction: -1 | 1) {
		const markerFrame = seekToMarker(direction, { markers, playHeadPosition: frame });
		if (markerFrame !== undefined) currentTime = secondsAtFrame(markerFrame, timing);
	}

	// Without the timeline (phones, share links without it, hidden, fullscreen) the markers go on the scrub bar
	const showMarkers = $derived(!timelineControls || timelineHidden || fullscreen);

	// A volume dragged down to 0 is silent like mute: the speaker then brings the sound back at the
	// last volume that could be heard, instead of only flipping mute underneath
	let audibleVolume = 1;
	$effect(() => {
		if (volume > 0) audibleVolume = volume;
	});
	function toggleSound() {
		if (volumeAvailable && volume === 0) {
			volume = audibleVolume;
			if (muted) onToggleMute?.();
			return;
		}
		onToggleMute?.();
	}

	function toggleViewMode() {
		viewMode = viewMode === "timeline" ? "shot-grid" : "timeline";
		if (viewMode === "shot-grid") paused = true;
	}

	// Pausing on purpose resets the speed; temporary pauses such as scrubbing keep it
	function togglePlayback() {
		if (viewMode === "shot-grid") {
			viewMode = "timeline";
			paused = false;
			return;
		}
		paused = !paused;
		if (paused) playbackRate = 1;
	}
</script>

<!-- A container: in a narrow video column the bar packs its controls tighter -->
<div class="@container w-full shrink-0 border-t border-base-300">
	<ScrubBar
		{markers}
		{timing}
		{durationFrames}
		bind:currentTime
		bind:paused
		{showMarkers}
		{thumbnails}
		{mobile}
	/>
	<!-- Below 48rem the centered play would push the add-marker button over the speed: play leaves
	the middle. Phones have fewer buttons and keep it centered -->
	<div
		class="grid w-full grid-cols-[1fr_auto_1fr] items-center gap-1 p-1 {mobile
			? ''
			: '@max-3xl:flex @max-3xl:justify-between'}"
	>
		<div class="flex items-center gap-2 justify-self-start">
			<Timecode
				bind:frame={() => frame, (f) => (currentTime = secondsAtFrame(f, timing))}
				frameRate={timing.frameRate}
				startFrame={timing.startFrameIndex}
				frameCount={durationFrames}
				editable={true}
				{mobile}
				{mobileLandscape}
			/>
			{#if !mobile}
				<span class="font-mono">|</span>
				<button
					class="font-mono"
					title="Change playback speed"
					onclick={() => (playbackRate = nextPlaybackRate(playbackRate))}
				>
					{playbackRate}×
				</button>
			{/if}
		</div>
		<!-- The add-marker button hangs off the left edge so play stays centered under the video -->
		<div class="relative flex items-center justify-center">
			{#if onCreateMarker}
				<button
					class="btn absolute right-full btn-square btn-ghost {mobile
						? ''
						: '@max-3xl:static'} {btnSize} {markerColor
						? 'hover:border-(--marker-color) hover:bg-(--marker-color) hover:text-(--marker-contrast)'
						: ''}"
					style:--marker-color={markerColor}
					style:--marker-contrast={markerColor ? contrastColor(markerColor) : undefined}
					title="Add marker at playhead (M)"
					aria-label="Add marker at playhead"
					data-guide={playerAvailable
						? "first-review/add-marker marker-ranges/add-marker marker-ranges/keys"
						: undefined}
					onclick={() => onCreateMarker()}
				>
					<DiamondPlus size={iconSize} />
				</button>
			{/if}
			{#if !mobile}
				<button
					class="btn btn-square btn-ghost {btnSize}"
					title="Jump to previous Marker on the left"
					onclick={() => seekToAdjacentMarker(-1)}
				>
					<ArrowLeft size={iconSize} />
				</button>
			{/if}
			<button
				class="btn btn-square btn-ghost {btnSize}"
				onclick={togglePlayback}
				data-guide={playerAvailable ? "first-review/play" : undefined}
			>
				{#if paused}
					<Play size={iconSize} />
				{:else}
					<Pause size={iconSize} />
				{/if}
			</button>
			{#if !mobile}
				<button
					class="btn btn-square btn-ghost {btnSize}"
					title="Jump to next Marker on the right"
					onclick={() => seekToAdjacentMarker(1)}
				>
					<ArrowRight size={iconSize} />
				</button>
			{/if}
		</div>
		<!-- Playback first, then what changes the layout around the video -->
		<div class="flex items-center gap-1 justify-self-end">
			{#if status && !fullscreen}{@render status()}{/if}
			{#if playerAvailable}
				{#if !mobile}
					<!-- Only mutes: the volume is in the settings -->
					<button
						class="btn btn-square btn-ghost {btnSize}"
						title={muted ? "Unmute" : "Mute"}
						onclick={toggleSound}
					>
						{#if muted || (volumeAvailable && volume === 0)}<VolumeX
								size={iconSize}
							/>{:else}<Volume2 size={iconSize} />{/if}
					</button>
				{/if}
				<PlaybackSettings
					bind:quality
					{qualities}
					bind:safeZone
					safeZoneUnavailable={safeZoneAvailable
						? undefined
						: (safeZoneUnavailable ?? "Only for vertical video")}
					{subtitleTracks}
					bind:subtitleTrack
					bind:volume
					volumeUnavailable={mobile
						? "Use your phone's buttons"
						: volumeAvailable
							? undefined
							: "Not during a screening"}
					{muted}
					onToggleMute={toggleSound}
					{btnSize}
					{iconSize}
					{mobile}
				/>
			{/if}
			{#if menu && !fullscreen}{@render menu({ btnSize, iconSize, mobile })}{/if}
			{#if playerAvailable && onFullscreen}
				<button
					class="btn btn-square btn-ghost {btnSize}"
					title={fullscreenActive ? "Exit Fullscreen (F)" : "Fullscreen (F)"}
					onclick={() => onFullscreen()}
				>
					{#if fullscreenActive}<Minimize size={iconSize} />{:else}<Maximize size={iconSize} />{/if}
				</button>
			{/if}
			{#if !fullscreen && timelineControls}
				<span class="mx-0.5 h-4 w-px bg-base-content/20" aria-hidden="true"></span>
				<button
					class="btn btn-square btn-ghost {btnSize}"
					title={timelineMode === "full"
						? "Compact Timeline"
						: timelineMode === "compact"
							? "Hide Timeline"
							: "Show Timeline"}
					data-guide={timelineMode === "hidden" ? "marker-ranges/show-timeline" : undefined}
					onclick={() => (timelineMode = nextTimelineMode(timelineMode))}
				>
					{#if timelineMode === "full"}<ChevronsDownUp
							size={iconSize}
						/>{:else if timelineMode === "compact"}<FoldVertical
							size={iconSize}
						/>{:else}<ChevronsUpDown size={iconSize} />{/if}
				</button>
				<button
					class="btn btn-square btn-ghost {btnSize}"
					title={viewMode === "timeline" ? "Show Shot Grid (G)" : "Show Video (G)"}
					onclick={toggleViewMode}
				>
					{#if viewMode === "timeline"}<LayoutGrid size={iconSize} />{:else}<Film
							size={iconSize}
						/>{/if}
				</button>
			{/if}
		</div>
	</div>
</div>
