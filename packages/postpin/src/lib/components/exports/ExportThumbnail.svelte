<script lang="ts">
	interface Props {
		src: string;
		alt: string;
		/** The picture's width / height; null for uploads from before it was known */
		aspect?: number | null;
	}
	let { src, alt, aspect = null }: Props = $props();

	// Older uploads don't know their size: the loaded image tells
	let naturalPortrait = $state(false);
	const portrait = $derived(aspect != null ? aspect < 1 : naturalPortrait);
</script>

<!-- The boxes are 16:9: vertical video is shown whole, on a blurred copy of itself instead of black
bars (like vertical video in a landscape feed) -->
<div class="relative size-full overflow-hidden">
	{#if portrait}
		<img
			{src}
			alt=""
			aria-hidden="true"
			loading="lazy"
			class="absolute inset-0 size-full scale-125 object-cover opacity-60 blur-xl"
		/>
	{/if}
	<img
		{src}
		{alt}
		loading="lazy"
		class="relative size-full transition duration-300 group-hover:scale-105 {portrait
			? 'object-contain'
			: 'object-cover'}"
		onload={(event) => {
			const img = event.currentTarget as HTMLImageElement;
			naturalPortrait = img.naturalHeight > img.naturalWidth;
		}}
	/>
</div>
