<script lang="ts">
	// Two letters for someone where a whole name doesn't fit ("Laurenz Jänsch" → "LJ"), on their
	// color (user-color.ts); plain without one (guests, deleted users). Full name as tooltip.
	import { initials } from "#lib/components/review/markers/marker-list.ts";
	import { userColor } from "#lib/user-color.ts";

	interface Props {
		name: string;
		/** userHue of their account */
		hue?: number | null;
		/** For the plain letters; the colored ones look the same everywhere */
		class?: string;
	}
	let { name, hue, class: className = "" }: Props = $props();
</script>

{#if hue != null}
	<span
		class="shrink-0 rounded-full px-1.5 py-px text-[10px] leading-4 font-semibold text-white"
		style:background-color={userColor(hue)}
		title={name}>{initials(name)}</span
	>
{:else}
	<span class="shrink-0 {className}" title={name}>{initials(name)}</span>
{/if}
