<script lang="ts">
	// The role of one grant at the right of the access list: "Editor ▾". The menu changes what they
	// may do through it (setGrantRole) and takes the access back. Read-only where the user may not
	// manage the grant, or where it is inherited from further up.
	import ChevronDown from "@lucide/svelte/icons/chevron-down";
	import Check from "@lucide/svelte/icons/check";
	import Trash from "@lucide/svelte/icons/trash-2";
	import type { GrantRole } from "@postpin-io/shared/db/enums";
	import { GRANT_ROLE_DESCRIPTIONS, GRANT_ROLE_LABELS } from "#lib/roles.ts";
	import type { GrantRoleView } from "./grants.remote";

	interface Props {
		role: GrantRoleView;
		/** Whose access it is, for the labels */
		name: string;
		/** May change the role and take the access back */
		canEdit?: boolean;
		/** Another action of the dialog is running */
		busy?: boolean;
		onchange?: (role: GrantRole) => void;
		onremove?: () => void;
		/** Why it can't be changed here, on the read-only label */
		readonlyTitle?: string;
	}
	let {
		role,
		name,
		canEdit = false,
		busy = false,
		onchange,
		onremove,
		readonlyTitle,
	}: Props = $props();

	const uid = $props.id();
	let menu = $state<HTMLElement>();

	const label = $derived(GRANT_ROLE_LABELS[role.effective]);
	/** Given more than their role in the organization lets them use */
	const capped = $derived(
		role.given !== role.effective
			? `Given as ${GRANT_ROLE_LABELS[role.given]}, but their role in the organization allows only ${label}`
			: undefined,
	);

	function pick(next: GrantRole) {
		menu?.hidePopover();
		if (next !== role.given) onchange?.(next);
	}

	function remove() {
		menu?.hidePopover();
		onremove?.();
	}
</script>

{#if canEdit}
	<button
		type="button"
		class="btn shrink-0 gap-1 btn-ghost px-2 font-normal btn-xs"
		popovertarget="grant-role-{uid}"
		style:anchor-name="--grant-role-{uid}"
		aria-label="{label}: change the access of {name}"
		title={capped}
		disabled={busy}
	>
		{label}
		<ChevronDown class="size-3.5 opacity-60" aria-hidden="true" />
	</button>
	<!-- In the top layer: the scrolling dialog doesn't clip it -->
	<ul
		bind:this={menu}
		id="grant-role-{uid}"
		popover
		class="menu dropdown dropdown-end z-50 w-64 rounded-box bg-base-100 p-2 shadow-lg"
		style:position-anchor="--grant-role-{uid}"
	>
		{#each role.options as option (option)}
			<li>
				<button
					type="button"
					class:menu-active={role.given === option}
					aria-pressed={role.given === option}
					onclick={() => pick(option)}
				>
					<span class="flex min-w-0 flex-1 flex-col items-start">
						<span>{GRANT_ROLE_LABELS[option]}</span>
						<span class="text-xs opacity-60">{GRANT_ROLE_DESCRIPTIONS[option]}</span>
					</span>
					{#if role.given === option}<Check class="size-4 shrink-0" aria-hidden="true" />{/if}
				</button>
			</li>
		{/each}
		<li class="mt-1 border-t border-base-300 pt-1">
			<button type="button" class="text-error" onclick={remove}>
				<Trash class="size-4" />
				Remove access
			</button>
		</li>
	</ul>
{:else}
	<span
		class="shrink-0 px-2 text-xs text-base-content/60"
		title={[capped, readonlyTitle].filter(Boolean).join(". ") || undefined}>{label}</span
	>
{/if}
