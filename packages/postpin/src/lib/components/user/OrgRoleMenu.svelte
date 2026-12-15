<script lang="ts">
	// The role of someone in the organization, on the members page: "Member ▾", like the role of a
	// grant in the access list. Used for members, pending invitations and the invite form.
	// "Can create projects" has its own column next to it (CreateProjectsToggle).
	import type { OrgRole } from "@postpin-io/shared/db/enums";
	import RoleMenu from "./RoleMenu.svelte";
	import { ORG_ROLE_DESCRIPTIONS, ORG_ROLE_LABELS } from "#lib/roles.ts";

	interface Props {
		role: OrgRole;
		/** The roles it may be changed to; the current one is always listed */
		options: readonly OrgRole[];
		/** Whose role it is, for the labels */
		name: string;
		busy?: boolean;
		onrole?: (role: OrgRole) => void;
	}
	let { role, options, name, busy = false, onrole }: Props = $props();

	const listed = $derived(options.includes(role) ? options : [role, ...options]);
</script>

<RoleMenu
	value={role}
	options={listed}
	labels={ORG_ROLE_LABELS}
	descriptions={ORG_ROLE_DESCRIPTIONS}
	ariaLabel="{ORG_ROLE_LABELS[role]}: change the role of {name}"
	size="sm"
	canEdit={listed.length > 1}
	{busy}
	onchange={onrole}
/>
