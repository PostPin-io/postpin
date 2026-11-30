<script lang="ts">
	import Logo from "#lib/components/layout/Logo.svelte";
	import Menu from "@lucide/svelte/icons/menu";
	import { page } from "$app/state";

	interface Props {
		/** The brand is out of sight: the page shows the logo big itself, as long as it is in view */
		brandHidden?: boolean;
	}
	let { brandHidden = false }: Props = $props();

	// /?about shows the landing page to signed-in users too; they go back to the app instead
	const signedIn = $derived(!!page.data.signedIn);

	const sections = [
		{ href: "#how-it-works", label: "How it works" },
		{ href: "#features", label: "Features" },
		{ href: "#editors", label: "Editors" },
		{ href: "#hosting", label: "Hosting" },
		{ href: "https://docs.postpin.io/about", label: "About us" },
		{ href: "https://docs.postpin.io", label: "Docs" },
	];

	// Faded out, and out of the tab order and away from clicks while it is
	const brandClass = $derived(brandHidden ? "pointer-events-none opacity-0" : "opacity-100");
</script>

<!--
	Same look as the app header: a base-200 navbar with daisyUI buttons and menus, over the full
	width with a line under it. Its content still lines up with the page. Solid, because a blur over
	the full width is repainted on every scrolled frame, which stutters in Safari.
-->
<header class="sticky top-0 z-50 border-b border-base-300 bg-base-200 px-4">
	<nav class="navbar mx-auto max-w-6xl px-0">
		<div class="navbar-start">
			<div class="dropdown lg:hidden">
				<div tabindex="0" role="button" class="btn btn-square btn-ghost" aria-label="Menu">
					<Menu class="size-5" />
				</div>
				<ul
					tabindex="-1"
					class="menu dropdown-content z-10 mt-2 w-52 rounded-box bg-base-100 p-2 shadow"
				>
					{#each sections as section (section.href)}
						<li><a href={section.href}>{section.label}</a></li>
					{/each}
				</ul>
			</div>
			<a
				href="/"
				class="btn btn-ghost text-xl transition-opacity duration-300 {brandClass}"
				tabindex={brandHidden ? -1 : undefined}
				aria-hidden={brandHidden}
			>
				<Logo class="h-6 w-auto" />
				PostPin
			</a>
		</div>
		<div class="navbar-center hidden lg:flex">
			<ul class="menu menu-horizontal px-1">
				{#each sections as section (section.href)}
					<li><a href={section.href}>{section.label}</a></li>
				{/each}
			</ul>
		</div>
		<div class="navbar-end gap-1">
			{#if signedIn}
				<a class="btn btn-primary" href="/dashboard">Open app</a>
			{:else}
				<a class="btn btn-ghost" href="/auth/login">Log in</a>
				<a class="btn btn-primary max-sm:hidden" href="/auth/signup">Create account</a>
			{/if}
		</div>
	</nav>
</header>
