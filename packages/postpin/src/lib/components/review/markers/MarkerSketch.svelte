<script lang="ts" module>
	/** Where a sketched marker sits, as parts of the strip's width (0 … 1) */
	export type SketchItem = (
		{ kind: "point"; at: number } | { kind: "range"; from: number; to: number }
	) & {
		/** Where it would have gone: faint */
		ghost?: boolean;
		/** Left out: a cross over it */
		crossed?: boolean;
	};
</script>

<script lang="ts">
	// A strip of the timeline's ruler with markers on it, drawn like the review's timeline draws them
	// (Timeline.svelte): a diamond on its lane line for a point, a half-transparent bar between two
	// edge triangles for a range. For the paste questions (PasteQuestion.svelte).
	import Diamond from "@lucide/svelte/icons/diamond";
	import MoveLeft from "@lucide/svelte/icons/move-left";
	import X from "@lucide/svelte/icons/x";
	import RangeEdgeIcon from "../timeline/RangeEdgeIcon.svelte";

	interface Props {
		items: SketchItem[];
		/** The markers' category color */
		color: string;
		/** Where the video ends: a line, and the time after it set apart */
		end?: number;
		/** Frame ticks along the top */
		ticks?: number[];
		/** A marker moved from one place to the other */
		arrow?: { from: number; to: number };
	}

	let { items, color, end, ticks = [], arrow }: Props = $props();

	const pct = (part: number) => `${part * 100}%`;
	/** Timeline.svelte's LINE_WIDTH: a point's diamond is centered on its 2px line */
	const LINE_WIDTH = 3;
</script>

<!-- base-200: the ruler is base-100 like the dialog around it, so it steps back a shade here -->
<div class="relative h-8 w-full rounded-sm bg-base-200" aria-hidden="true">
	{#each ticks as tick, i (i)}
		<div class="absolute top-0 h-2 border-l border-base-content/20" style="left: {pct(tick)}"></div>
	{/each}

	{#if end !== undefined}
		<div
			class="absolute inset-y-0 right-0 rounded-r-sm text-base-content"
			style="left: {pct(
				end,
			)}; background: repeating-linear-gradient(135deg, transparent 0 4px, color-mix(in srgb, currentColor 12%, transparent) 4px 5px)"
		></div>
		<div class="absolute inset-y-0 border-l-2 border-base-content/60" style="left: {pct(end)}">
			<span class="absolute -top-4 -translate-x-1/2 text-[10px] leading-none text-base-content/60">
				End
			</span>
		</div>
	{/if}

	{#each items as item, i (i)}
		{@const faded = item.ghost ? "opacity-30" : ""}
		{#if item.kind === "range"}
			{#each [item.from, item.to] as at, edge (edge)}
				<div
					class="absolute bottom-0 h-2 border-l {faded} {edge === 1 ? '-translate-x-px' : ''}"
					style="left: {pct(at)}; border-color: {color}"
				></div>
			{/each}
			<div
				class="absolute bottom-1 h-2 rounded-sm {faded}"
				style="left: {pct(item.from)}; width: max(2px, {pct(
					item.to - item.from,
				)}); background-color: color-mix(in srgb, {color} 50%, transparent)"
			></div>
			{#each ["start", "end"] as const as edge (edge)}
				<div
					class="absolute bottom-0 {faded} {edge === 'end' ? '-translate-x-full' : ''}"
					style="left: {pct(edge === 'start' ? item.from : item.to)}"
				>
					<RangeEdgeIcon {edge} fill={color} strokeWidth={0} />
				</div>
			{/each}
		{:else}
			<div
				class="absolute bottom-0 h-2 border border-l-2 {faded}"
				style="left: {pct(item.at)}; border-color: {color}"
			></div>
			<div
				class="absolute bottom-0 -translate-x-1/2 {faded}"
				style="left: calc({pct(item.at)} + {LINE_WIDTH / 2}px)"
			>
				<Diamond class="block" size={16} fill={color} strokeWidth={0} />
			</div>
		{/if}
		{#if item.crossed}
			{@const at = item.kind === "range" ? (item.from + item.to) / 2 : item.at}
			<X
				class="absolute top-0 -translate-x-1/2 text-error"
				style="left: {pct(at)}"
				size={14}
				strokeWidth={3}
			/>
		{/if}
	{/each}

	{#if arrow}
		<MoveLeft
			class="absolute top-0 -translate-x-1/2 text-base-content/60"
			style="left: {pct((arrow.from + arrow.to) / 2)}"
			size={16}
		/>
	{/if}
</div>
