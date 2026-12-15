<script lang="ts">
	// The role of one grant at the right of the access list: "Editor ▾". The menu changes what they
	// may do through it (setGrantRole) and takes the access back. Read-only where the user may not
	// manage the grant, or where it is inherited from further up.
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
	title={canEdit ? undefined : readonlyTitle}
>
	{#snippet extra(close)}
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
				Remove access
			</button>
		</li>
	{/snippet}
</RoleMenu>
