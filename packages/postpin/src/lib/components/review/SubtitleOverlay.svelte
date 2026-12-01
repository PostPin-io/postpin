<script lang="ts">
	// The subtitles at the playhead, over the bottom of the video like a player shows them. Sized by
	// the video's width, so a phone video in a narrow column gets smaller text than a wide screen.
	import type { SubtitleCue } from "@postpin-io/shared/logic/subtitles";

	let {
		cues,
		time,
		raised = false,
	}: {
		cues: SubtitleCue[];
		time: number;
		/** Higher up, clear of the controls over the bottom of the vertical layout */
		raised?: boolean;
	} = $props();

	/** The cues shown at `time`: sorted by start, so search for the last one that started */
	const shown = $derived.by(() => {
		let low = 0;
		let high = cues.length;
		while (low < high) {
			const mid = (low + high) >> 1;
			if (cues[mid]!.start <= time) low = mid + 1;
			else high = mid;
		}
		// overlapping cues: a few before it may still run
		const at: SubtitleCue[] = [];
		for (let i = low - 1; i >= 0 && i >= low - 8; i--) {
			if (cues[i]!.end > time) at.unshift(cues[i]!);
		}
		return at;
	});
</script>

<div class="@container pointer-events-none absolute inset-0" aria-live="off">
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
