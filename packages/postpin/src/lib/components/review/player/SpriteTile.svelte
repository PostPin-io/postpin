<script lang="ts">
	// One tile of a seek sprite sheet, scaled to a height: the sheet is clipped to the tile. With a
	// fallback, its small tile lies underneath: shown at once from the sheets loaded ahead, covered
	// by the full tile as soon as that sheet has arrived
	import type { ThumbnailImage } from "#lib/components/review/export-view.ts";

	let {
		tile,
		height,
		class: className = "",
	}: {
		tile: ThumbnailImage & { width: number; height: number };
		/** shown this high in CSS pixels, the tile's own height if left out */
		height?: number;
		class?: string;
	} = $props();

	const scale = $derived((height ?? tile.height) / tile.height);
	const fallback = $derived(tile.fallback);
</script>

<div
	class="relative overflow-hidden {className}"
	style:width="{tile.width * scale}px"
	style:height="{tile.height * scale}px"
	aria-hidden="true"
>
	{#if fallback}
		<div
			class="absolute top-0 left-0 origin-top-left overflow-hidden"
			style:width="{fallback.width}px"
			style:height="{fallback.height}px"
			style:transform="scale({(tile.width * scale) / fallback.width})"
		>
			<img
				src={fallback.url}
				alt=""
				class="absolute max-w-none"
				style:left="{-fallback.coords.x}px"
				style:top="{-fallback.coords.y}px"
			/>
		</div>
	{/if}
	<!-- Positioned after the fallback, so it paints over it; nothing until its sheet loads -->
	<div
		class="relative origin-top-left overflow-hidden"
		style:width="{tile.width}px"
		style:height="{tile.height}px"
		style:transform="scale({scale})"
	>
		<img
			src={tile.url}
			alt=""
			class="absolute max-w-none"
			style:left="{-(tile.coords?.x ?? 0)}px"
			style:top="{-(tile.coords?.y ?? 0)}px"
		/>
	</div>
</div>
