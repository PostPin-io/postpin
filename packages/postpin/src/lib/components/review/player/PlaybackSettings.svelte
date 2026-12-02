<script lang="ts">
	// The player's settings that only change what this viewer sees and hears: volume (also on the
	// speaker button), quality and the safe-zone overlay. A popover, not a menu: it stays open, so
	// the overlays can be compared on the picture. The speed isn't in here; it sits next to the
	// timecode, where it is always needed. A setting that doesn't apply right now stays in place,
	// greyed out with the reason, so the popover keeps its shape and the setting can be found.
	import Settings2 from "@lucide/svelte/icons/settings-2";
	import MonitorPlay from "@lucide/svelte/icons/monitor-play";
	import Smartphone from "@lucide/svelte/icons/smartphone";
	import Captions from "@lucide/svelte/icons/captions";
	import Volume2 from "@lucide/svelte/icons/volume-2";
	import VolumeX from "@lucide/svelte/icons/volume-x";
	import { SAFE_ZONES, type SafeZone } from "../overlays/safe-zones.ts";
	import PopoverSection from "../PopoverSection.svelte";
	import SegmentedControl from "../SegmentedControl.svelte";

	let {
		quality = $bindable<number | "auto">("auto"),
		qualities = [],
		safeZone = $bindable<SafeZone>("off"),
		safeZoneUnavailable,
		subtitleTracks = [],
		subtitleTrack = $bindable<string | null>(null),
		volume = $bindable(1),
		volumeUnavailable,
		muted = false,
		onToggleMute,
		btnSize,
		iconSize,
		mobile = false,
	}: {
		quality?: number | "auto";
		/** Rendition heights; none for a video that isn't streamed in renditions */
		qualities?: number[];
		safeZone?: SafeZone;
		/** Why the overlays are off, e.g. a landscape video; unset when they can be picked */
		safeZoneUnavailable?: string;
		/** The export's subtitle tracks, to pick one to show over the video */
		subtitleTracks?: { id: string; name: string }[];
		/** The one shown, or none */
		subtitleTrack?: string | null;
		volume?: number;
		/** Why the volume can't be set here, e.g. on phones; unset when it can */
		volumeUnavailable?: string;
		muted?: boolean;
		onToggleMute?: () => void;
		btnSize: string;
		iconSize: number;
		/** A sheet along the bottom edge instead of a popover above the button */
		mobile?: boolean;
	} = $props();

	const uid = $props.id();
	const qualityUnavailable = $derived(
		qualities.length > 0 ? undefined : "Not available for this video",
	);
	// Something isn't on its default: the gear is tinted, as nothing else on the bar shows it
	const changed = $derived(
		(!qualityUnavailable && quality !== "auto") ||
			(!safeZoneUnavailable && safeZone !== "off") ||
			subtitleTrack !== null,
	);

	// Turning the volume up while muted means to hear it
	function setVolume(value: number) {
		volume = value;
		if (muted && value > 0) onToggleMute?.();
	}

	// Without renditions only "Auto" is shown, greyed out
	const qualityOptions = $derived<(number | "auto")[]>(["auto", ...qualities]);
	const size = $derived(mobile ? ("btn-sm" as const) : ("btn-xs" as const));
</script>

<button
	type="button"
	class="btn btn-square btn-ghost {btnSize} {changed ? 'text-primary' : ''}"
	popovertarget="playback-settings-{uid}"
	style:anchor-name="--playback-settings-{uid}"
	title="Playback settings"
	aria-label="Playback settings"
>
	<Settings2 size={iconSize} />
</button>
<div
	id="playback-settings-{uid}"
	popover="auto"
	style:position-anchor="--playback-settings-{uid}"
	class="m-0 bg-base-100 p-0 text-sm text-base-content shadow-lg {mobile
		? 'settings-sheet rounded-t-box pb-3'
		: 'settings-popover w-80 max-w-[calc(100vw-1rem)] rounded-box'}"
>
	<!-- Not on the popover itself: its display would keep it visible while closed -->
	<div class="divide-y divide-base-300">
		<PopoverSection label="Volume" icon={Volume2} unavailable={volumeUnavailable}>
			<div class="flex items-center gap-2">
				<button
					type="button"
					class="btn btn-square btn-ghost {size}"
					title={muted ? "Unmute" : "Mute"}
					onclick={() => onToggleMute?.()}
				>
					{#if muted || (!volumeUnavailable && volume === 0)}<VolumeX size={16} />{:else}<Volume2
							size={16}
						/>{/if}
				</button>
				<input
					type="range"
					class="range flex-1 range-xs"
					min="0"
					max="1"
					step="0.05"
					aria-label="Volume"
					disabled={!!volumeUnavailable}
					value={volumeUnavailable ? 1 : muted ? 0 : volume}
					oninput={(e) => setVolume(Number(e.currentTarget.value))}
				/>
			</div>
		</PopoverSection>
		<PopoverSection label="Quality" icon={MonitorPlay} unavailable={qualityUnavailable}>
			<SegmentedControl
				label="Video quality"
				options={qualityOptions.map((option) => ({
					value: option,
					label: option === "auto" ? "Auto" : `${option}p`,
				}))}
				value={qualityUnavailable ? undefined : quality}
				disabled={!!qualityUnavailable}
				onselect={(option) => (quality = option)}
				{size}
			/>
		</PopoverSection>
		<PopoverSection
			label="Subtitles"
			icon={Captions}
			unavailable={subtitleTracks.length === 0 ? "None on this export" : undefined}
		>
			<SegmentedControl
				label="Subtitles"
				options={[
					{ value: "", label: "Off" },
					...subtitleTracks.map((track) => ({
						value: track.id,
						// One track is just on; between several, the name says which
						label: subtitleTracks.length === 1 ? "On" : track.name,
						title: track.name,
					})),
				]}
				value={subtitleTracks.length === 0 ? undefined : (subtitleTrack ?? "")}
				disabled={subtitleTracks.length === 0}
				onselect={(id) => (subtitleTrack = id || null)}
				{size}
			/>
		</PopoverSection>
		<PopoverSection label="Safe zone" icon={Smartphone} unavailable={safeZoneUnavailable}>
			<SegmentedControl
				label="Safe-zone overlay"
				options={SAFE_ZONES.map((zone) => ({
					value: zone.value,
					label: zone.short,
					title: zone.label,
				}))}
				value={safeZoneUnavailable ? undefined : safeZone}
				disabled={!!safeZoneUnavailable}
				onselect={(zone) => (safeZone = zone)}
				{size}
			/>
		</PopoverSection>
	</div>
</div>

<style>
	/* Above the button, right-aligned to it: the bar sits at the bottom of the video */
	.settings-popover {
		position: fixed;
		inset: auto;
		bottom: anchor(top);
		right: anchor(right);
		margin-bottom: 0.25rem;
		position-try-fallbacks: flip-inline;
	}
	.settings-sheet {
		position: fixed;
		inset: auto 0 0 0;
		width: 100%;
		max-width: 100%;
	}
</style>
