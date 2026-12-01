<script lang="ts">
	// The subtitles at the playhead, over the bottom of the video like a player shows them. Laid
	// out on the picture, not the player around it (letterbox or pillarbox, see pictureBox), and
	// sized by its width: a phone video gets smaller text than a wide screen, even in fullscreen.
	import { pictureBox, type Size } from "@postpin-io/shared/logic/pointers";
	import type { SubtitleCue } from "@postpin-io/shared/logic/subtitles";

	let {
		cues,
		time,
		videoSize,
		raised = false,
	}: {
		cues: SubtitleCue[];
		time: number;
		videoSize?: Size;
		/** Higher up, clear of the controls over the bottom of the vertical layout */
		raised?: boolean;
	} = $props();

	let width = $state(0);
	let height = $state(0);
	const picture = $derived(pictureBox({ width, height }, videoSize ?? { width: 0, height: 0 }));

	/**
	 * The latest end of the cues up to each index. Imported tracks may overlap, a long cue can still
	 * run after many short ones started: the search back stops only once none before can.
	 */
	const latestEnd = $derived.by(() => {
		const ends: number[] = [];
		let latest = -Infinity;
		for (const cue of cues) {
			latest = Math.max(latest, cue.end);
			ends.push(latest);
		}
		return ends;
	});

	/** The cues shown at `time`: sorted by start, so search for the last one that started */
	const shown = $derived.by(() => {
		let low = 0;
		let high = cues.length;
		while (low < high) {
			const mid = (low + high) >> 1;
			if (cues[mid]!.start <= time) low = mid + 1;
			else high = mid;
		}
		const at: SubtitleCue[] = [];
		for (let i = low - 1; i >= 0 && latestEnd[i]! > time; i--) {
			if (cues[i]!.end > time) at.unshift(cues[i]!);
		}
		return at;
	});
</script>

<div
	class="pointer-events-none absolute inset-0"
	aria-live="off"
	bind:clientWidth={width}
	bind:clientHeight={height}
>
	<div
		class="@container absolute"
		style:left="{picture.x}px"
		style:top="{picture.y}px"
		style:width="{picture.width}px"
		style:height="{picture.height}px"
	>
		{#if shown.length > 0}
			<div
				class="absolute inset-x-[5%] {raised
					? 'bottom-[24%]'
					: 'bottom-[7%]'} flex flex-col items-center gap-1 text-center"
			>
				{#each shown as cue (cue)}
					<p
						class="rounded-sm bg-black/75 px-[0.4em] py-[0.1em] text-[clamp(11px,3.4cqw,34px)] leading-snug font-medium whitespace-pre-line text-white"
					>
						{cue.text}
					</p>
				{/each}
			</div>
		{/if}
	</div>
</div>
