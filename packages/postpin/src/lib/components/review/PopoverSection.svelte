<script lang="ts">
	// One section of the player bar's popovers (settings, ⋯): a heading with, on the right, why it's
	// greyed out, then its controls. Shortcuts aren't shown here; the shortcuts overview (?) has them. The popover stacks them with a line between.
	import type { Component, Snippet } from "svelte";

	let {
		label,
		icon: Icon,
		unavailable,
		detail,
		children,
	}: {
		label: string;
		/** Marks the section at a glance, like the items of a menu */
		icon?: Component<{ size?: number | string; class?: string }>;
		/** Why the section can't be used right now */
		unavailable?: string;
		/** A line of context below the heading */
		detail?: Snippet;
		children: Snippet;
	} = $props();
</script>

<section class="px-4 py-3">
	<header class="mb-2">
		<p class="flex items-center justify-between gap-2 text-xs">
			<span class="flex items-center gap-1.5 font-semibold text-base-content/70">
				{#if Icon}<Icon size={14} class="shrink-0" />{/if}
				{label}
			</span>
			{#if unavailable}
				<span class="text-base-content/40">{unavailable}</span>
			{/if}
		</p>
		{#if detail}
			<div class="mt-0.5 text-xs text-base-content/50">{@render detail()}</div>
		{/if}
	</header>
	{@render children()}
</section>
