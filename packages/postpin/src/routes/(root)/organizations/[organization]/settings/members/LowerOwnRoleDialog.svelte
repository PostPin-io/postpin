<script lang="ts">
	import EyeOff from "@lucide/svelte/icons/eye-off";
	import Settings from "@lucide/svelte/icons/settings";
	import ShieldMinus from "@lucide/svelte/icons/shield-minus";
	import Undo from "@lucide/svelte/icons/undo-2";
	import Users from "@lucide/svelte/icons/users";
	import { isOrgWide, orgRoleLabel } from "#lib/roles.ts";
	import { OrgRole } from "@postpin-io/shared/db/enums";

	// Asks back before you give yourself a lower role: you can't raise it again yourself.

	let { onconfirm }: { onconfirm: (role: OrgRole) => Promise<void> } = $props();

	let dialog = $state<HTMLDialogElement>();
	let from = $state<OrgRole>(OrgRole.OWNER);
	let to = $state<OrgRole>(OrgRole.MEMBER);
	let busy = $state(false);
	let problem = $state<string | null>(null);

	export function open(current: OrgRole, next: OrgRole) {
		from = current;
		to = next;
		problem = null;
		dialog?.showModal();
	}

	async function confirm() {
		busy = true;
		problem = null;
		try {
			// Changing your own role reloads the page, so on success the dialog just stays until then
			await onconfirm(to);
		} catch (e) {
			problem = `Your role was not changed: ${(e as Error).message}`;
			busy = false;
		}
	}
</script>

<!-- Closing it any other way (Escape, backdrop) keeps the role -->
<dialog class="modal" bind:this={dialog}>
	<div class="modal-box max-w-md">
		<h3 class="flex items-center gap-2 text-lg font-bold">
			<ShieldMinus size={20} /> Make yourself {orgRoleLabel(to)}?
		</h3>
		<p class="mt-2 text-sm text-base-content/60">
			You are {orgRoleLabel(from)} of this organization now.
		</p>
		<ul class="mt-4 grid gap-2.5 text-sm">
			{#if from === OrgRole.OWNER}
				<li class="flex items-center gap-3">
					<Settings size={18} class="shrink-0 text-base-content/60" />
					You can no longer rename or delete the organization.
				</li>
			{/if}
			{#if isOrgWide(from) && !isOrgWide(to)}
				<li class="flex items-center gap-3">
					<Users size={18} class="shrink-0 text-base-content/60" />
					You can no longer manage members and settings.
				</li>
				<li class="flex items-center gap-3">
					<EyeOff size={18} class="shrink-0 text-base-content/60" />
					You only see the projects you are given access to.
				</li>
			{/if}
			<li class="flex items-center gap-3">
				<Undo size={18} class="shrink-0 text-base-content/60" />
				You can't undo this yourself. Only {from === OrgRole.OWNER
					? "another owner"
					: "an admin or owner"} can give you your role back.
			</li>
		</ul>

		{#if problem}<p role="alert" class="mt-3 text-sm text-error">{problem}</p>{/if}

		<div class="modal-action">
			<button class="btn" disabled={busy} onclick={() => dialog?.close()}>Keep my role</button>
			<button class="btn btn-error" disabled={busy} onclick={confirm}>
				Make me {orgRoleLabel(to)}
				{#if busy}<span class="loading loading-xs loading-spinner"></span>{/if}
			</button>
		</div>
	</div>
	<form method="dialog" class="modal-backdrop"><button disabled={busy}>close</button></form>
</dialog>
