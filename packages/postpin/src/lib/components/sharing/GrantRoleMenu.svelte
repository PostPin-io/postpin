<script lang="ts">
	// The role of one grant at the right of the access list: "Editor ▾". The menu changes what they
	// may do through it (setGrantRole) and takes the access back. On a whole project or timeline it
	// can also limit the access to some timelines or exports inside. Read-only where the user may not
	// manage the grant. Inherited from further up, it changes this place only (`note` says so).
	import ListChecks from "@lucide/svelte/icons/list-checks";
	import Trash from "@lucide/svelte/icons/trash-2";
	import type { GrantRole } from "@postpin-io/shared/db/enums";
	import RoleMenu from "#lib/components/user/RoleMenu.svelte";
	import { GRANT_ROLE_DESCRIPTIONS, GRANT_ROLE_LABELS, GRANT_ROLES } from "#lib/roles.ts";

	interface Props {
		role: GrantRole;
		/** Whose access it is, for the labels */
		name: string;
		/** May change the role and take the access back */
		canEdit?: boolean;
		/** Another action of the dialog is running */
		busy?: boolean;
		onchange?: (role: GrantRole) => void;
		onremove?: () => void;
		/** "Remove access", or what taking it back means here */
		removeLabel?: string;
		/** On a whole project or timeline: limits it to some places inside ("Limit to timelines…") */
		onlimit?: () => void;
		limitLabel?: string;
		/** Above the roles: what picking one does here */
		note?: string;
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
		removeLabel = "Remove access",
		onlimit,
		limitLabel,
		note,
		readonlyTitle,
	}: Props = $props();
</script>

<RoleMenu
	value={role}
	options={GRANT_ROLES}
	labels={GRANT_ROLE_LABELS}
	descriptions={GRANT_ROLE_DESCRIPTIONS}
	ariaLabel="{GRANT_ROLE_LABELS[role]}: change the access of {name}"
	{canEdit}
	{busy}
	{onchange}
	{note}
	title={canEdit ? undefined : readonlyTitle}
>
	{#snippet extra(close)}
		{#if onlimit && limitLabel}
			<li>
				<button
					type="button"
					onclick={() => {
						close();
						onlimit();
					}}
				>
					<ListChecks class="size-4" />
					{limitLabel}
				</button>
			</li>
		{/if}
		<li>
			<button
				type="button"
				class="text-error"
				onclick={() => {
					close();
					onremove?.();
				}}
			>
				<Trash class="size-4" />
				{removeLabel}
			</button>
		</li>
	{/snippet}
</RoleMenu>
