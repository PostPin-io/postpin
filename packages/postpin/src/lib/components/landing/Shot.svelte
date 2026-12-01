<script lang="ts">
	interface Props {
		/** File name in static/landing, without extension and without -light/-dark */
		name: string;
		alt: string;
		width: number;
		height: number;
		/** The screenshot exists as <name>-light.webp and <name>-dark.webp (web screenshots) */
		themed?: boolean;
		class?: string;
	}
	let { name, alt, width, height, themed = false, class: className = "" }: Props = $props();
</script>

<figure
	class="overflow-hidden rounded-box border border-base-300 bg-base-200 shadow-lg {className}"
>
	<picture>
		{#if themed}
			<source srcset="/landing/{name}-dark.webp" media="(prefers-color-scheme: dark)" />
		{/if}
		<img
			src={themed ? `/landing/${name}-light.webp` : `/landing/${name}.webp`}
			{alt}
			{width}
			{height}
			loading="lazy"
			decoding="async"
			class="block h-auto w-full"
		/>
	</picture>
</figure>
