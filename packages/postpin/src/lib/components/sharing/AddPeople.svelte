<script lang="ts">
	// The search field of the access list. Filters both lists of the dialog (who has access, who
	// could be added); Enter adds the one person left. An unknown e-mail address offers an
	// invitation instead: they join the organization with access to this project, timeline or export.
	import { authClient } from "#lib/auth-client.ts";
	import { remoteErrorMessage, remoteErrorStatus } from "#lib/remote-error.ts";
	import {
		canInviteAs,
		ROLE_LABELS,
		roleAllows,
		TARGET_INVITE_ROLES,
		toRole,
		type InviteRole,
	} from "#lib/roles.ts";
	import { Role } from "@postpin-io/shared/db/enums";
	import { inviteMember } from "../../../routes/(root)/organizations/[organization]/settings/members/members.remote";
	import { getTargetAccess } from "./grants.remote";

	interface Props {
		target: { type: "project" | "timeline" | "export"; id: string };
		search: string;
		/** E-mail addresses of everyone in the organization: those are added, not invited */
		knownEmails: string[];
		/** Who would be added on Enter: the only match left */
		single: { name: string } | null;
		onadd: () => void;
	}
	let { target, search = $bindable(), knownEmails, single, onadd }: Props = $props();

	const activeMember = authClient.useActiveMember();
	const role = $derived(toRole($activeMember.data?.role));
	const mayInvite = $derived(role ? roleAllows(role, "invitation", "create") : false);
	const inviteRoles = $derived(role ? TARGET_INVITE_ROLES.filter((r) => canInviteAs(role, r)) : []);

	let inviteRole: InviteRole = $state(Role.REVIEWER);
	let busy = $state(false);
	let message = $state<{ text: string; error: boolean } | null>(null);

	const query = $derived(search.trim().toLowerCase());
	const isEmail = $derived(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(query));
	const offerInvite = $derived(
		mayInvite && isEmail && !knownEmails.some((e) => e.toLowerCase() === query),
	);

	async function invite() {
		const email = search.trim();
		busy = true;
		message = null;
		try {
			await inviteMember({ email, role: inviteRole, target });
			// They show up in the list as invited, with access here
			await getTargetAccess(target).refresh();
			message = { text: `Invited ${email}.`, error: false };
			search = "";
		} catch (e) {
			const status = remoteErrorStatus(e);
			// 409: already in the org
			const text =
				status === 409
					? `${email} is already in your organization.`
					: status === 400
						? "This doesn't look like a valid e-mail address."
						: `Could not invite: ${remoteErrorMessage(e)}`;
			message = { text, error: true };
		}
		busy = false;
	}

	function submit(event: SubmitEvent) {
		event.preventDefault();
		if (busy) return;
		if (offerInvite) invite();
		else if (single) onadd();
	}
</script>

<form class="flex flex-col gap-2" onsubmit={submit}>
	<input
		type="search"
		placeholder={mayInvite ? "Search, or invite by e-mail" : "Search people"}
		aria-label="Search people, or an e-mail address to invite"
		autocomplete="off"
		data-guide="project-access/add"
		class="input w-full"
		bind:value={search}
		oninput={() => (message = null)}
	/>

	{#if offerInvite}
		<div class="flex flex-wrap items-center gap-2 rounded-box bg-base-200 p-2">
			<p class="min-w-0 flex-1 text-sm">
				Invite <span class="font-medium break-all">{search.trim()}</span> as
			</p>
			<div class="flex items-center gap-2">
				<select
					class="select w-auto select-sm"
					aria-label="Role"
					bind:value={inviteRole}
					disabled={busy}
				>
					{#each inviteRoles as r (r)}
						<option value={r}>{ROLE_LABELS[r]}</option>
					{/each}
				</select>
				<button class="btn btn-primary btn-sm" disabled={busy}>Send</button>
			</div>
		</div>
	{/if}

	{#if message}
		<p class="text-sm {message.error ? 'text-error' : 'text-success'}">{message.text}</p>
	{/if}
</form>
