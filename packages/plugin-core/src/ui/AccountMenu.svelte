<script lang="ts">
	import Settings from "@lucide/svelte/icons/settings";
	import Globe from "@lucide/svelte/icons/globe";
	import Info from "@lucide/svelte/icons/info";
	import LogOut from "@lucide/svelte/icons/log-out";
	import User from "@lucide/svelte/icons/user";
	import { initials, userColor, userHue } from "@postpin-io/shared/logic/user-avatar";
	import type { Account } from "./account";
	import { getBridges } from "./context";

	interface Props {
		account: Account;
		expanded: boolean;
		onSettings?: () => void;
		onInfo: () => void;
	}

	let { account, expanded = $bindable(), onSettings, onInfo }: Props = $props();
	let root: HTMLDivElement;
	let trigger: HTMLButtonElement;
	const { host } = getBridges();
	const label = $derived(account.name || account.email);
	const color = $derived(userColor(userHue(account.id || label)));

	// Adobe's webview can click a button without focusing it. Toggle on click, independently of focus.
	function closeOutside(event: Event) {
		if (expanded && !event.composedPath().includes(root)) expanded = false;
	}

	function onKeydown(event: KeyboardEvent) {
		if (expanded && event.key === "Escape") {
			expanded = false;
			trigger.focus();
		}
	}

	function select(action: () => void) {
		expanded = false;
		action();
	}
</script>

<svelte:window
	onpointerdowncapture={closeOutside}
	onfocusin={closeOutside}
	onkeydown={onKeydown}
	onblur={() => (expanded = false)}
/>

<div bind:this={root} class="relative shrink-0 [-webkit-app-region:no-drag] [app-region:no-drag]">
	<button
		bind:this={trigger}
		type="button"
		class="btn btn-ghost btn-sm btn-circle"
		aria-expanded={expanded}
		aria-controls={expanded ? "account-menu" : undefined}
		onclick={() => (expanded = !expanded)}
		aria-label="Account"
		title={label || "Account"}
	>
		{#if label}
			<span
				class="inline-grid size-6 place-items-center rounded-full text-[10px] leading-none font-semibold text-white"
				style:background-color={color}
			>
				<span class="[text-box:trim-both_cap_alphabetic]">{initials(label).slice(0, 2)}</span>
			</span>
		{:else}
			<User size={16} />
		{/if}
	</button>
	{#if expanded}
		<ul
			id="account-menu"
			class="menu absolute end-0 top-full z-30 mt-1 max-h-[calc(100vh-3rem)] w-60 max-w-[calc(100vw-2rem)] flex-nowrap overflow-y-auto rounded-box bg-base-200 p-2 shadow-lg"
		>
			<li class="mb-1 border-b border-base-content/10 px-3 pt-1 pb-3">
				<div
					class="menu-title block min-w-0 p-0 text-xs font-normal wrap-anywhere text-base-content/70"
				>
					<div class="text-sm font-semibold text-base-content">
						{label || "Account"}
					</div>
					{#if account.name && account.email}<div>{account.email}</div>{/if}
				</div>
			</li>
			<li>
				<button
					type="button"
					class="whitespace-nowrap"
					onclick={() => select(() => host.openInBrowser("/"))}
				>
					<Globe size={15} /> Open in Browser
				</button>
			</li>
			{#if onSettings}
				<li>
					<button type="button" onclick={() => select(onSettings)}>
						<Settings size={15} /> Settings
					</button>
				</li>
			{/if}
			<li><button type="button" onclick={() => select(onInfo)}><Info size={15} /> Info</button></li>
			<li class="mt-1 border-t border-base-content/10 pt-1">
				<button type="button" onclick={() => select(() => host.logout())}
					><LogOut size={15} /> Log out</button
				>
			</li>
		</ul>
	{/if}
</div>
