<script lang="ts">
	// The search field of the access list. Clicking into it, or its arrow, opens everyone who can
	// be added here, each with a role and "Add": members without access, and people invited for
	// other places. Typing filters them and the "People" list of the dialog; a new e-mail address
	// offers an invitation instead. Who sees some items in here already is never among them: their
	// access is widened in their own row only. docs/plans/access-list.md
	import ChevronDown from "@lucide/svelte/icons/chevron-down";
	import Mail from "@lucide/svelte/icons/mail";
	import UserPlus from "@lucide/svelte/icons/user-plus";
	import { tick } from "svelte";
	import { GrantRole } from "@postpin-io/shared/db/enums";
	import { authClient } from "#lib/auth-client.ts";
	import Avatar from "#lib/components/user/Avatar.svelte";
	import {
		canInviteAs,
		GRANT_ROLE_LABELS,
		GRANT_ROLES,
		grantRolesFor,
		inviteRoleFor,
		ROLE_LABELS,
		roleAllows,
		suggestedGrantRole,
		TARGET_INVITE_ROLES,
		toRole,
		type InviteRole,
	} from "#lib/roles.ts";
	import { enterAction, inviteAddress, matchesPerson } from "./access-search.ts";
	import type { getTargetAccess } from "./grants.remote";

	type Person = Awaited<ReturnType<typeof getTargetAccess>>["candidates"][number];

	interface Props {
		search: string;
		/** The suggestions are open */
		open: boolean;
		/** Who can be added here */
		candidates: Person[];
		/** E-mail addresses of everyone in the organization: those are added, not invited */
		knownEmails: string[];
		/** How many in "People" match the search: then Enter adds nobody */
		peopleMatches: number;
		/** Key of the person or "invite" whose action is running; any: all buttons wait */
		busyKey: string | null;
		/** role: what they may do here */
		onadd: (p: Person, role: GrantRole) => void;
		/** role: the organization role the invitation carries, grantRole what they may do here */
		oninvite: (email: string, role: InviteRole, grantRole: GrantRole) => void;
	}
	let {
		search = $bindable(),
		open = $bindable(),
		candidates,
		knownEmails,
		peopleMatches,
		busyKey,
		onadd,
		oninvite,
	}: Props = $props();

	const uid = $props.id();
	let root = $state<HTMLElement>();
	let panel = $state<HTMLElement>();

	const activeMember = authClient.useActiveMember();
	const myRole = $derived(toRole($activeMember.data?.role));
	const mayInvite = $derived(myRole ? roleAllows(myRole, "invitation", "create") : false);
	/** Roles to invite with: those whose organization role we may invite as */
	const inviteRoles = $derived(
		myRole
			? GRANT_ROLES.filter(
					(r) =>
						TARGET_INVITE_ROLES.includes(inviteRoleFor(r)) && canInviteAs(myRole, inviteRoleFor(r)),
				)
			: [],
	);

	let inviteRole: GrantRole = $state(GrantRole.REVIEWER);
	/** Role picked per suggestion, by person */
	const picked = $state<Record<string, GrantRole>>({});
	const keyOf = (p: Person) => `${p.ref.type}:${p.ref.id}`;
	const roleOf = (p: Person) => picked[keyOf(p)] ?? suggestedGrantRole(p.role);

	const suggestions = $derived(candidates.filter((p) => matchesPerson(p, search)));
	const invite = $derived(inviteAddress(search, knownEmails, mayInvite));
	const busy = $derived(busyKey !== null);

	function sendInvite(email: string) {
		oninvite(email, inviteRoleFor(inviteRole), inviteRole);
	}

	async function onkeydown(event: KeyboardEvent) {
		if (event.key === "Enter") {
			event.preventDefault();
			if (busy) return;
			const action = enterAction({ search, suggestions, peopleMatches, invite });
			if (action?.type === "invite") sendInvite(action.email);
			else if (action?.type === "add") onadd(action.person, roleOf(action.person));
		} else if (event.key === "Escape" && open) {
			// The suggestions close first, the dialog only on the next Escape
			event.preventDefault();
			open = false;
		} else if (event.key === "ArrowDown") {
			event.preventDefault();
			open = true;
			await tick();
			panel?.querySelector<HTMLElement>("button, select")?.focus();
		}
	}
</script>

<!-- Clicks elsewhere close the suggestions -->
<svelte:document
	onpointerdown={(e) => {
		if (open && root && !root.contains(e.target as Node)) open = false;
	}}
/>

<div
	bind:this={root}
	class="flex flex-col gap-1"
	onfocusout={(e) => {
		// Tabbing out of field and suggestions; a click lands with no focus target (Safari)
		const next = e.relatedTarget as Node | null;
		if (next && !root?.contains(next)) open = false;
	}}
>
	<div class="input w-full pr-1" data-guide="project-access/add">
		<UserPlus class="size-4 shrink-0 opacity-60" aria-hidden="true" />
		<input
			type="text"
			class="min-w-0 grow border-0 bg-transparent p-0 shadow-none focus:ring-0"
			placeholder={mayInvite ? "Search people or invite by email" : "Search people"}
			aria-label={mayInvite ? "Search people or invite by email" : "Search people"}
			aria-describedby={open ? undefined : "add-people-hint-{uid}"}
			autocomplete="off"
			spellcheck="false"
			bind:value={search}
			onfocus={() => (open = true)}
			onclick={() => (open = true)}
			oninput={() => (open = true)}
			{onkeydown}
		/>
		<button
			type="button"
			class="btn btn-square btn-ghost btn-xs"
			aria-label={open ? "Hide people to add" : "Show people to add"}
			aria-expanded={open}
			aria-controls="add-people-{uid}"
			onclick={() => (open = !open)}
		>
			<ChevronDown
				class="size-4 opacity-60 transition-transform {open ? 'rotate-180' : ''}"
				aria-hidden="true"
			/>
		</button>
	</div>

	<span id="add-people-hint-{uid}" class="sr-only">Opens a list of everyone you can add</span>
	{#if open}
		<div
			bind:this={panel}
			id="add-people-{uid}"
			class="overflow-hidden rounded-box border border-base-300 bg-base-100 shadow-lg"
		>
			{#if invite}
				<div class="flex flex-col gap-1 border-b border-base-300 p-2">
					<div class="flex flex-wrap items-center gap-2">
						<Mail class="size-4 shrink-0 text-base-content/60" aria-hidden="true" />
						<p class="min-w-0 flex-1 text-sm">
							Invite <span class="font-medium break-all">{invite}</span> as
						</p>
						<select
							class="select w-auto select-sm"
							aria-label="Role"
							bind:value={inviteRole}
							disabled={busy}
						>
							{#each inviteRoles as r (r)}
								<option value={r}>{GRANT_ROLE_LABELS[r]}</option>
							{/each}
						</select>
						<button
							type="button"
							class="btn btn-primary btn-sm"
							disabled={busy}
							onclick={() => sendInvite(invite)}
						>
							{#if busyKey === "invite"}<span class="loading loading-xs loading-spinner"
								></span>{/if}
							Send invite
						</button>
					</div>
					<p class="text-xs text-base-content/60">
						They join your organization as {ROLE_LABELS[inviteRoleFor(inviteRole)]} and get access here
						once they accept.
					</p>
				</div>
			{/if}

			{#if suggestions.length || !invite}
				<ul
					class="flex max-h-[min(18rem,40dvh)] flex-col overflow-y-auto p-1"
					aria-label="People to add"
				>
					{#each suggestions as p (keyOf(p))}
						{@const key = keyOf(p)}
						<li class="flex items-center gap-2 rounded-field px-2 py-1.5 hover:bg-base-200">
							<span class="flex">
								{#if p.pending}
									<Avatar name={p.email} variant="invitation" size="lg" />
								{:else}
									<Avatar image={p.image} name={p.name} hue={p.hue} size="lg" />
								{/if}
							</span>
							<div class="min-w-0 flex-1">
								<p class="truncate text-sm">{p.name}</p>
								<p class="flex min-w-0 items-center gap-1 text-xs text-base-content/60">
									{#if p.pending}
										<Mail class="size-3 shrink-0" aria-hidden="true" />
										<span class={p.pending.expired ? "text-warning" : ""}
											>{p.pending.expired ? "Invitation expired" : "Invited"}</span
										>
									{:else}
										<span class="truncate">{p.email}</span>
									{/if}
								</p>
							</div>
							<select
								class="select w-auto shrink-0 select-xs"
								aria-label="Role for {p.name}"
								value={roleOf(p)}
								onchange={(e) => (picked[key] = e.currentTarget.value as GrantRole)}
								disabled={busy}
							>
								{#each grantRolesFor(p.role) as r (r)}
									<option value={r}>{GRANT_ROLE_LABELS[r]}</option>
								{/each}
							</select>
							<button
								type="button"
								class="btn shrink-0 btn-outline btn-primary btn-xs"
								title={p.pending ? "They get it when they accept the invitation" : undefined}
								disabled={busy}
								onclick={() => onadd(p, roleOf(p))}
							>
								{#if busyKey === key}<span class="loading loading-xs loading-spinner"></span>{/if}
								Add
							</button>
						</li>
					{:else}
						<li class="px-2 py-1.5 text-sm text-base-content/60">
							{#if !search.trim()}
								Everyone in your organization has access already.
							{:else if peopleMatches > 0}
								Already listed under People.
							{:else}
								Nobody else matches.{mayInvite
									? " Type an e-mail address to invite someone new."
									: ""}
							{/if}
						</li>
					{/each}
				</ul>
			{/if}
		</div>
	{/if}
</div>
