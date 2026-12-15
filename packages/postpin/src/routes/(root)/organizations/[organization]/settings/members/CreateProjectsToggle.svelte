<script lang="ts">
	// "Can create projects" of a member or invitation, in its own column next to the role.
	// Owners and admins always may and have no switch.
	import { CREATE_PROJECTS_LABEL } from "#lib/roles.ts";
	import { OrgRole } from "@postpin-io/shared/db/enums";

	interface Props {
		role: OrgRole;
		checked: boolean;
		/** May switch it; otherwise it is only shown */
		canChange?: boolean;
		/** Whose it is, for the label */
		name: string;
		busy?: boolean;
		onchange?: (value: boolean) => void;
	}
	let { role, checked, canChange = false, name, busy = false, onchange }: Props = $props();
</script>

{#if role !== OrgRole.MEMBER}
	<span class="text-sm text-base-content/60" title="Owners and admins can always create projects"
		>Always</span
	>
{:else if canChange}
	<input
		type="checkbox"
		class="toggle toggle-primary toggle-sm"
		aria-label="{CREATE_PROJECTS_LABEL}: {name}"
		{checked}
		disabled={busy}
		onchange={(e) => onchange?.(e.currentTarget.checked)}
	/>
{:else}
	<span class="text-sm text-base-content/60">{checked ? "Yes" : "No"}</span>
{/if}
