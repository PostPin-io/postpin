<script lang="ts" generics="R extends string">
	// A role as a small button, "Editor ▾", with a menu of the roles to pick, each with a line on
	// what it allows. Shared by the access list (grant roles) and the members page (organization
	// roles), so both look and read alike. Read-only as plain text where it can't be changed.
	import ChevronDown from "@lucide/svelte/icons/chevron-down";
	import Check from "@lucide/svelte/icons/check";
	import type { Snippet } from "svelte";

	interface Props {
		value: R;
		options: readonly R[];
		labels: Record<R, string>;
		descriptions: Record<R, string>;
		/** For the button's label: "Editor: change the access of Mia" */
		ariaLabel: string;
		canEdit?: boolean;
		busy?: boolean;
		/** Larger button, for tables (the access list uses the small one) */
		size?: "xs" | "sm";
		onchange?: (value: R) => void;
		/** Shown as the button's tooltip, and on the read-only label */
		title?: string;
		/** Above the roles: a line on what picking one does here */
		note?: string;
		/** Under the roles, after a line: more actions (close the menu with `close`) */
		extra?: Snippet<[close: () => void]>;
	}
	let {
		value,
		options,
		labels,
		descriptions,
		ariaLabel,
		canEdit = false,
		busy = false,
		size = "xs",
		onchange,
		title,
		note,
		extra,
	}: Props = $props();

	const uid = $props.id();
	let menu = $state<HTMLElement>();

	const close = () => menu?.hidePopover();

	function pick(next: R) {
		close();
		if (next !== value) onchange?.(next);
	}
</script>

{#if canEdit}
	<button
		type="button"
		class="btn shrink-0 gap-1 font-normal {size === 'sm'
			? 'border-base-300 btn-outline btn-sm'
			: 'btn-ghost px-2 btn-xs'}"
		popovertarget="role-menu-{uid}"
		style:anchor-name="--role-menu-{uid}"
		aria-label={ariaLabel}
		{title}
		disabled={busy}
	>
		{labels[value]}
		{#if busy}
			<span class="loading loading-xs loading-spinner"></span>
		{:else}
			<ChevronDown class="size-3.5 opacity-60" aria-hidden="true" />
		{/if}
	</button>
	<!-- In the top layer: a scrolling dialog or table doesn't clip it -->
	<ul
		bind:this={menu}
		id="role-menu-{uid}"
		popover
		class="menu dropdown dropdown-end z-50 w-64 rounded-box bg-base-100 p-2 shadow-lg"
		style:position-anchor="--role-menu-{uid}"
	>
		{#if note}
			<li class="menu-title px-3 pt-1 pb-2 text-xs font-normal text-base-content/60">{note}</li>
		{/if}
		{#each options as option (option)}
			<li>
				<button
					type="button"
					class:menu-active={value === option}
					aria-pressed={value === option}
					onclick={() => pick(option)}
				>
					<span class="flex min-w-0 flex-1 flex-col items-start">
						<span>{labels[option]}</span>
						<span class="text-xs opacity-60">{descriptions[option]}</span>
					</span>
					{#if value === option}<Check class="size-4 shrink-0" aria-hidden="true" />{/if}
				</button>
			</li>
		{/each}
		{#if extra}
			<li class="pointer-events-none my-1 border-t border-base-300" aria-hidden="true"></li>
			{@render extra(close)}
		{/if}
	</ul>
{:else}
	<span class="shrink-0 px-2 text-base-content/60 {size === 'sm' ? 'text-sm' : 'text-xs'}" {title}
		>{labels[value]}</span
	>
{/if}
