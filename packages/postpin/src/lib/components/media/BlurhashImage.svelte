<!--
@component
An `<img>` with its blurhash (https://blurha.sh) as the background until it has loaded: in the
server-rendered HTML already, so nothing is empty while scripts load. Without a hash it is a plain
image. Fills its parent unless `frameClass` sizes it: the parent or the frame has the size and the
rounding.
-->
<script lang="ts">
	import type { HTMLImgAttributes } from "svelte/elements";
	import { blurhashDataUrl } from "./blurhash.ts";

	type Props = HTMLImgAttributes & {
		blurhash?: string | null;
		/** Classes of the box around image and placeholder */
		frameClass?: string;
		/** Aspect ratio of that box, for boxes that are portrait or landscape by their image */
		frameAspect?: number;
	};
	let {
		blurhash,
		frameClass = "size-full",
		frameAspect,
		class: className = "",
		...rest
	}: Props = $props();

	const placeholder = $derived(blurhash ? blurhashDataUrl(blurhash) : null);

	let img = $state<HTMLImageElement>();
	let loaded = $state(false);

	$effect(() => {
		// cached images can finish before hydration, so their load event is never seen
		if (img?.complete && img.naturalWidth > 0) loaded = true;
	});
</script>

<!-- the background stays underneath, so the image fades in over it -->
<div
	class="{frameClass} bg-cover bg-center"
	style:aspect-ratio={frameAspect}
	style:background-image={placeholder ? `url(${placeholder})` : undefined}
>
	<img
		bind:this={img}
		{...rest}
		onload={() => (loaded = true)}
		class="{className} {placeholder && !loaded ? 'opacity-0' : 'opacity-100'}"
	/>
</div>
