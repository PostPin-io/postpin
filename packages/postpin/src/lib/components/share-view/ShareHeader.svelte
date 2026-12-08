<script lang="ts">
	import StickyNote from "@lucide/svelte/icons/sticky-note";
	import Logo from "#lib/components/layout/Logo.svelte";
	import ThemeMenu from "#lib/components/layout/ThemeMenu.svelte";
	import type { Snippet } from "svelte";

	interface Props {
		exportName: string;
		guestName: string | null;
		hasNote: boolean;
		noteVisible?: boolean;
		/** Shown before the note button, e.g. the layout toggle */
		actions?: Snippet;
		/** Over a picture (the vertical review): no bar of its own, light text */
		overlay?: boolean;
	}
	let {
		exportName,
		guestName,
		hasNote,
		noteVisible = $bindable(false),
		actions,
		overlay = false,
	}: Props = $props();
</script>

<header
	class="navbar min-h-12 gap-3 px-3 {overlay
		? 'text-white [text-shadow:0_1px_2px_rgb(0_0_0/0.6)]'
		: 'border-b border-base-300 bg-base-100'}"
>
	<Logo class="size-6 shrink-0" />
	<h1 class="min-w-0 flex-1 truncate font-semibold">{exportName}</h1>
	{#if actions}{@render actions()}{/if}
	{#if hasNote}
		<button
			class="btn btn-ghost btn-sm"
			aria-label="Note"
			class:btn-active={noteVisible}
			aria-pressed={noteVisible}
			onclick={() => (noteVisible = !noteVisible)}
		>
			<StickyNote size={16} /> <span class="max-sm:hidden">Note</span>
		</button>
	{/if}
	<!-- Guests have no account menu, which holds the theme for the team -->
	<ThemeMenu />
	{#if guestName}
		<span class="hidden text-sm sm:inline {overlay ? 'text-white/70' : 'text-base-content/60'}"
			>{guestName}</span
		>
	{/if}
</header>
