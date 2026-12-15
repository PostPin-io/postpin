<script lang="ts">
	// A person: their picture in a ring of their color, or their initials on it (user-color.ts).
	// Without a color (guests, deleted users) a plain person icon; invitations get a mail icon.
	import User from "@lucide/svelte/icons/user";
	import Mail from "@lucide/svelte/icons/mail";
	import { initials } from "#lib/components/review/markers/marker-list.ts";
	import { userColor } from "#lib/user-color.ts";

	interface Props {
		image?: string | null;
		/** For the initials and the tooltip */
		name?: string | null;
		/** userHue of their account; none: no account behind it */
		hue?: number | null;
		variant?: "member" | "invitation" | "guest";
		/** md: 16px, one letter; lg: 20px, two; xl: 24px, two */
		size?: "md" | "lg" | "xl";
	}
	let { image, name, hue, variant = "member", size = "md" }: Props = $props();
	const Icon = $derived(variant === "invitation" ? Mail : User);
	const box = $derived(size === "xl" ? "size-6" : size === "lg" ? "size-5" : "size-4");
	const letters = $derived(name ? initials(name).slice(0, size === "md" ? 1 : 2) : "");
	const color = $derived(variant === "member" && hue != null ? userColor(hue) : null);
</script>

{#if image && variant === "member"}
	<img
		src={image}
		alt=""
		class="shrink-0 rounded-full object-cover {box}"
		class:ring-2={!!color}
		style:--tw-ring-color={color}
	/>
{:else if color && letters}
	<!-- The inner span trims its line box to the capitals (initials are always upper case):
	     otherwise the font's ascent and descent center, not the letters, and they sit about a pixel
	     low. On its own element because text-box isn't inherited into the anonymous grid item. -->
	<span
		class="inline-grid shrink-0 place-items-center rounded-full leading-none font-semibold text-white select-none {box} {size ===
		'xl'
			? 'text-[10px]'
			: 'text-[9px]'}"
		style:background-color={color}
		aria-hidden="true"><span class="[text-box:trim-both_cap_alphabetic]">{letters}</span></span
	>
{:else}
	<Icon class="shrink-0 text-base-content/60 {box}" />
{/if}
