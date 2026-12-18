<script lang="ts">
	import Aperture from "@lucide/svelte/icons/aperture";
	import { blurhashDataUrl } from "#lib/components/media/blurhash.ts";

	interface Props {
		src: string;
		alt: string;
		/** The picture's width / height; null for uploads from before it was known */
		aspect?: number | null;
		/** Shown until the image has loaded (https://blurha.sh) */
		blurhash?: string | null;
	}
	let { src, alt, aspect = null, blurhash = null }: Props = $props();

	const placeholder = $derived(blurhash ? blurhashDataUrl(blurhash) : null);
	let img = $state<HTMLImageElement>();
	let loaded = $state(false);
	// Older uploads don't know their size: the loaded image tells
	let naturalPortrait = $state(false);
	$effect(() => {
		// cached images can finish before hydration, so their load event is never seen
		if (img?.complete && img.naturalWidth > 0) {
			loaded = true;
			naturalPortrait = img.naturalHeight > img.naturalWidth;
		}
	});
	const portrait = $derived(aspect != null ? aspect < 1 : naturalPortrait);
	// A thumbnail that doesn't load (missing, link expired) leaves the blurhash or an icon, never
	// the browser's broken image with its alt text. Per src, so a new link tries again.
	let failedSrc = $state<string | null>(null);
	const failed = $derived(failedSrc === src);
</script>

<!-- The boxes are 16:9: vertical video is shown whole, on a blurred copy of itself instead of black
bars (like vertical video in a landscape feed). The blurhash stays underneath, so the image fades in
over it -->
<div
	class="relative size-full overflow-hidden bg-cover bg-center"
	style:background-image={placeholder ? `url(${placeholder})` : undefined}
>
	{#if failed}
		<div
			class="flex size-full items-center justify-center text-base-content/30"
			role="img"
			aria-label={alt}
		>
			{#if !placeholder}<Aperture />{/if}
		</div>
	{:else}
		{#if portrait}
			<img
				{src}
				alt=""
				aria-hidden="true"
				loading="lazy"
				class="absolute inset-0 size-full scale-125 object-cover blur-xl {placeholder && !loaded
					? 'opacity-0'
					: 'opacity-60'}"
			/>
		{/if}
		<img
			bind:this={img}
			{src}
			{alt}
			loading="lazy"
			class="relative size-full transition duration-300 group-hover:scale-105 {portrait
				? 'object-contain'
				: 'object-cover'} {placeholder && !loaded ? 'opacity-0' : 'opacity-100'}"
			onload={(event) => {
				const image = event.currentTarget as HTMLImageElement;
				naturalPortrait = image.naturalHeight > image.naturalWidth;
				loaded = true;
			}}
			onerror={() => (failedSrc = src)}
		/>
	{/if}
</div>
