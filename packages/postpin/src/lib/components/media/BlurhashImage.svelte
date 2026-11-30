<!--
@component
An `<img>` with its blurhash (https://blurha.sh) painted underneath until it has loaded. Without a
hash it is a plain image. Fills its parent unless `frameClass` sizes it: the parent or the frame
has the size and the rounding.
-->
<script lang="ts">
	import type { HTMLImgAttributes } from "svelte/elements";
	import { paintBlurhash } from "./blurhash.ts";

	type Props = HTMLImgAttributes & {
		blurhash?: string | null;
		/** Classes of the box around image and placeholder */
		frameClass?: string;
	};
	let { blurhash, frameClass = "size-full", class: className = "", ...rest }: Props = $props();

	let img = $state<HTMLImageElement>();
	let loaded = $state(false);

	$effect(() => {
		// cached images can finish before hydration, so their load event is never seen
		if (img?.complete && img.naturalWidth > 0) loaded = true;
	});
</script>

<div class="relative {frameClass}">
	<!-- stays underneath, so the image fades in over it -->
	{#if blurhash}
		<canvas
			{@attach paintBlurhash(blurhash)}
			width="32"
			height="32"
			class="pointer-events-none absolute inset-0 size-full"
			aria-hidden="true"
		></canvas>
	{/if}
	<img
		bind:this={img}
		{...rest}
		onload={() => (loaded = true)}
		class="relative {className} {blurhash && !loaded ? 'opacity-0' : 'opacity-100'}"
	/>
</div>
