<script lang="ts">
	// One tile of a seek sprite sheet, scaled to a height: the sheet is clipped to the tile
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
</script>

<div
	class="overflow-hidden {className}"
	style:width="{tile.width * scale}px"
	style:height="{tile.height * scale}px"
	aria-hidden="true"
>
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
