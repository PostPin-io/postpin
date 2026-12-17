<script lang="ts">
	import { resolve } from "$app/paths";
	import { page } from "$app/state";
	import { authClient } from "#lib/auth-client.ts";
	import { afterNavigate, goto } from "$app/navigation";

	import GraduationCap from "@lucide/svelte/icons/graduation-cap";
	import Keyboard from "@lucide/svelte/icons/keyboard";
	import Menu from "@lucide/svelte/icons/menu";
	import Settings from "@lucide/svelte/icons/settings";
	import Shield from "@lucide/svelte/icons/shield";
	import User from "@lucide/svelte/icons/user";
	import UserGroup from "@lucide/svelte/icons/user-group";
	import { isOrgWide, toOrgRole } from "#lib/roles.ts";
	import { theme } from "#lib/theme.svelte.ts";
	import { THEME_OPTIONS } from "#lib/components/layout/theme-options.ts";

	import type { Snippet } from "svelte";
	import Logo from "#lib/components/layout/Logo.svelte";

	import Breadcrumbs from "#lib/components/layout/Breadcrumbs.svelte";
	import GuideButton from "#lib/components/guides/GuideButton.svelte";
	import ExportShareButton from "#lib/components/layout/ExportShareButton.svelte";
	import Avatar from "#lib/components/user/Avatar.svelte";
	import { userHue } from "#lib/user-color.ts";

	const session = authClient.useSession();
	const organizations = authClient.useListOrganizations();
	// Mobile menu: closes again after every navigation
	let menuOpen = $state(false);
	afterNavigate(() => (menuOpen = false));

	let activeOrganizationId = $derived($session.data?.session.activeOrganizationId);
	let activeOrganization = $derived(
		$organizations.data?.find((org) => org.id === activeOrganizationId),
	);
	// Inviting into the whole organization is for admins and owners: the members settings
	const activeMember = authClient.useActiveMember();
	const activeRole = $derived(toOrgRole($activeMember.data?.role));
	const mayInviteToOrg = $derived(activeRole ? isOrgWide(activeRole) : false);

	async function switchOrganization(organizationId: string) {
		(document.activeElement as HTMLElement | null)?.blur();
		const { error } = await authClient.organization.setActive({ organizationId });
		if (error) {
			alert(`Could not switch organization: ${error.message}`);
			return;
		}
		// Refreshed as part of the navigation: a separate refreshAll() would start while still on the
		// old page and reload its queries (the breadcrumbs of the old project among them) outside the
		// navigation, which can leave them on screen after it, see refreshAllWhenIdle
		await goto(resolve("/(root)/dashboard"), { replaceState: true, refreshAll: true });
	}

	async function logout() {
		await authClient.signOut();
		await goto(resolve("/auth/login"));
	}

	interface Props {
		children?: Snippet;
		/** Buttons next to the account menu (desktop only, like the menu itself) */
		actions?: Snippet;
		/** Pages with keyboard shortcuts get an account menu entry that lists them */
		onshowshortcuts?: () => void;
		/** Over a picture (the vertical review): no bar of its own, light text, until the menu opens */
		overlay?: boolean;
	}

	let { children, actions, onshowshortcuts, overlay = false }: Props = $props();
</script>

{#snippet accountItems(mobile: boolean)}
	{#if $organizations.data?.length}
		<li class="menu-title">Organizations</li>
		{#each $organizations.data as org (org.id)}
			<li>
				<button
					class:menu-active={org.id === activeOrganizationId}
					onclick={() => switchOrganization(org.id)}
				>
					{org.name}
				</button>
			</li>
		{/each}
		<li></li>
	{/if}
	<!-- links to other pages: all with an icon -->
	<li>
		<a href={resolve("/(root)/profile")}>
			<User class="size-4" />
			Profile
		</a>
	</li>
	{#if activeOrganization}
		<li>
			<a
				href={resolve("/(root)/organizations/[organization]/settings", {
					organization: activeOrganization.slug,
				})}
			>
				<Settings class="size-4" />
				Settings
			</a>
		</li>
		<!-- every role sees the members tab of the settings (only admins change anything there) -->
		<li>
			<a
				href={resolve("/(root)/organizations/[organization]/settings/members", {
					organization: activeOrganization.slug,
				})}
			>
				<UserGroup class="size-4" />
				Members
			</a>
		</li>
	{/if}
	<li>
		<a href={resolve("/(root)/guides")} data-guide="postpin-guides/page">
			<GraduationCap class="size-4" />
			PostPin Guides
		</a>
	</li>
	{#if onshowshortcuts && !mobile}
		<li>
			<button
				type="button"
				onclick={() => {
					// The dropdown stays open while it has focus
					(document.activeElement as HTMLElement | null)?.blur();
					onshowshortcuts();
				}}
			>
				<Keyboard class="size-4" />
				Keyboard shortcuts
				<kbd class="ml-auto kbd kbd-xs">?</kbd>
			</button>
		</li>
	{/if}
	{#if mobile && page.data.isSystemAdmin}
		<li>
			<a href={resolve("/(root)/admin")}>
				<Shield class="size-4" />
				System
			</a>
		</li>
	{/if}
	<li></li>
	<!-- actions: theme and logout -->
	<!-- a row like the items above, so it lines up with them and the dividers -->
	<li>
		<div class="cursor-default justify-between py-1 hover:bg-transparent active:bg-transparent!">
			Theme
			<div class="join" role="group" aria-label="Theme">
				{#each THEME_OPTIONS as { value, label, icon: Icon } (value)}
					<button
						type="button"
						class="btn join-item btn-square btn-xs"
						class:btn-active={theme.preference === value}
						aria-pressed={theme.preference === value}
						title={label}
						onclick={() => theme.set(value)}
					>
						<Icon class="size-3.5" />
						<span class="sr-only">{label}</span>
					</button>
				{/each}
			</div>
		</div>
	</li>
	<li></li>
	<li><button onclick={logout}>Logout</button></li>
{/snippet}

<!--
	`collapse` isolates the header into its own stacking context, so without a z-index its
	dropdowns would open behind any positioned page content below it.
-->
<header
	class="w-full rounded-md max-lg:collapse max-lg:z-50 {overlay && !menuOpen
		? 'header-overlay bg-transparent'
		: 'bg-base-200 shadow-sm'}"
>
	<input id="navbar-1-toggle" class="peer hidden" type="checkbox" bind:checked={menuOpen} />
	<label for="navbar-1-toggle" class="fixed inset-0 hidden max-lg:peer-checked:block"></label>

	<nav class="collapse-title navbar max-lg:px-2">
		<div class="navbar-start min-w-0 max-lg:w-auto max-lg:flex-1">
			<label
				for="navbar-1-toggle"
				class="btn btn-square btn-ghost lg:hidden"
				aria-label="Menu"
				data-guide="postpin-guides/menu"
			>
				<Menu class="size-5" />
			</label>
			<a
				href={resolve("/(root)/dashboard")}
				class="btn btn-ghost text-xl max-lg:btn-square"
				aria-label="Dashboard"
				data-guide="navigation/go-home navigation/home"
			>
				<Logo class="h-6 w-auto" />
				<span class="flex items-center gap-2 max-lg:hidden">
					{#if activeOrganization}
						{activeOrganization.name}
						<span class="font-normal text-base-content/40">|</span>
					{/if}
					PostPin
				</span>
			</a>
			{#if activeOrganization && mayInviteToOrg}
				{@const org = activeOrganization}
				<a
					class="btn btn-square btn-ghost btn-sm max-lg:hidden lg:btn-xs"
					title="Members of this organization"
					aria-label="Members of this organization"
					href={resolve("/(root)/organizations/[organization]/settings/members", {
						organization: org.slug,
					})}
				>
					<UserGroup class="size-3.5" />
				</a>
			{/if}
			<GuideButton guide="navigation" />
			<Breadcrumbs />
			{#if page.data.isSystemAdmin}
				<ul class="menu menu-horizontal px-1 max-lg:hidden">
					<li><a href={resolve("/(root)/admin")}>System</a></li>
				</ul>
			{/if}
		</div>
		{#if children}
			<div class="navbar-center hidden lg:flex">{@render children()}</div>
		{/if}
		<!-- Phones: only the share button, the account menu lives in the collapsed menu there -->
		<div class="navbar-end gap-1 max-lg:w-auto max-lg:flex-none">
			{#if actions}<div class="contents max-lg:hidden">{@render actions()}</div>{/if}
			<ExportShareButton />
			<div class="dropdown dropdown-end max-lg:hidden">
				<div tabindex="0" role="button" class="btn btn-ghost" data-guide="postpin-guides/menu">
					{#if $session.data}
						<!-- Your own color, as the others see you (user-color.ts) -->
						<Avatar
							image={$session.data.user.image}
							name={$session.data.user.name}
							hue={userHue($session.data.user.id)}
							size="lg"
						/>
					{/if}
					{$session.data?.user.name ?? "Account"}
				</div>
				<ul
					tabindex="-1"
					class="menu dropdown-content z-10 mt-2 w-56 rounded-box bg-base-100 p-2 shadow"
				>
					{@render accountItems(false)}
				</ul>
			</div>
		</div>
	</nav>

	<div class="collapse-content z-1 lg:hidden">
		<ul class="menu w-full">
			<li class="menu-title">{$session.data?.user.name ?? "Account"}</li>
			{@render accountItems(true)}
		</ul>
	</div>
</header>

<style>
	/* Light text over the picture; the menus that open from it keep the theme's colors */
	.header-overlay {
		--theme-content: var(--color-base-content);
	}
	.header-overlay > nav {
		--color-base-content: white;
		color: white;
		text-shadow: 0 1px 2px rgb(0 0 0 / 0.6);
	}
	.header-overlay > nav :global(svg) {
		filter: drop-shadow(0 1px 2px rgb(0 0 0 / 0.6));
	}
	.header-overlay :global(.dropdown-content) {
		--color-base-content: var(--theme-content);
		color: var(--color-base-content);
		text-shadow: none;
	}
	.header-overlay :global(.dropdown-content svg) {
		filter: none;
	}
</style>
