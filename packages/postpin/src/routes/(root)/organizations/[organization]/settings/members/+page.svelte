<script lang="ts">
	import PageMeta from "#lib/components/layout/PageMeta.svelte";
	import {
		getInviteLinks,
		cancelInvitation,
		changeInvitationRole,
		changeMemberRole,
		getOrg,
		inviteMember as inviteMemberCommand,
		removeMember,
		resendInvitation,
		setInvitationCanCreateProjects,
		setMemberCanCreateProjects,
	} from "./members.remote";

	import { page } from "$app/state";
	import {
		CREATE_PROJECTS_DESCRIPTION,
		CREATE_PROJECTS_LABEL,
		hasRoleOrHigher,
		type InviteRole,
	} from "#lib/roles.ts";

	import { OrgRole } from "@postpin-io/shared/db/enums";
	import MemberGrantsModal from "./MemberGrantsModal.svelte";
	import LowerOwnRoleDialog from "./LowerOwnRoleDialog.svelte";
	import CreateProjectsToggle from "./CreateProjectsToggle.svelte";
	import InviteLinks from "#lib/components/sharing/InviteLinks.svelte";
	import GuideButton from "#lib/components/guides/GuideButton.svelte";
	import Avatar from "#lib/components/user/Avatar.svelte";
	import OrgRoleMenu from "#lib/components/user/OrgRoleMenu.svelte";
	import { userHue } from "#lib/user-color.ts";
	import ChevronDown from "@lucide/svelte/icons/chevron-down";
	import ChevronUp from "@lucide/svelte/icons/chevron-up";
	import Search from "@lucide/svelte/icons/search";
	import {
		DEFAULT_MEMBER_SORT,
		matchesMember,
		nextSort,
		sortMembers,
		type MemberSortKey,
	} from "./member-sort.ts";
	let grantsModal: MemberGrantsModal | null = null;
	let lowerOwnRoleDialog: LowerOwnRoleDialog | null = null;

	const org = $derived(await getOrg(page.params.organization!));
	const orgTarget = $derived({ type: "organization" as const, id: org.id }); // bzw. organizationId
	// Loaded here with `await` so InviteLinks mounts with data: a `.current` result arriving during
	// a navigation can stay stale
	const inviteLinksLoaded = $derived(
		org.canManageInviteLinks
			? await getInviteLinks(orgTarget).then(
					() => true,
					() => true,
				)
			: false,
	);

	/** Click a column heading to sort by it, again to turn the order around */
	let sort = $state(DEFAULT_MEMBER_SORT);
	let query = $state("");
	const members = $derived(
		sortMembers(
			org.members.filter((m) => matchesMember(m, query)),
			sort,
		),
	);

	let changingRoleOf = $state<string | null>(null);
	async function changeRole(memberId: string, newRole: OrgRole) {
		// Lowering your own role can't be undone by yourself: ask first
		if (memberId === org.myMemberId && !hasRoleOrHigher(newRole, org.myRole)) {
			lowerOwnRoleDialog?.open(org.myRole, newRole);
			return;
		}
		changingRoleOf = memberId;
		try {
			await changeMemberRole({ memberId, role: newRole });
		} catch (e) {
			alert(`Could not change role: ${(e as Error).message}`);
			changingRoleOf = null;
			return;
		}
		await getOrg(page.params.organization!).refresh();
		changingRoleOf = null;
	}
	/** Confirmed in LowerOwnRoleDialog, which shows the error if it fails */
	async function lowerOwnRole(role: OrgRole) {
		await changeMemberRole({ memberId: org.myMemberId, role });
		// Header, menus and useActiveMember still hold the old role
		location.reload();
	}
	async function setCreateProjects(memberId: string, canCreateProjects: boolean) {
		changingRoleOf = memberId;
		try {
			await setMemberCanCreateProjects({ memberId, canCreateProjects });
		} catch (e) {
			alert(`Could not change it: ${(e as Error).message}`);
		}
		await getOrg(page.params.organization!).refresh();
		changingRoleOf = null;
	}

	let removingMemberId = $state<string | null>(null);

	async function remove(member: (typeof org.members)[number]) {
		if (
			!confirm(`Remove ${member.user.name} from ${org.name}? They lose access to everything in it.`)
		)
			return;
		removingMemberId = member.id;
		try {
			await removeMember(member.id);
		} catch (e) {
			alert(`Could not remove member: ${(e as Error).message}`);
		}
		removingMemberId = null;
	}

	let inviting = $state(false);
	let inviteEmail = $state("");
	let inviteRole: InviteRole = $state(OrgRole.MEMBER);
	/** Who is invited into the organization is on the team: on by default */
	let inviteCreatesProjects = $state(true);

	async function inviteMember() {
		inviting = true;
		try {
			await inviteMemberCommand({
				email: inviteEmail,
				role: inviteRole,
				canCreateProjects: inviteCreatesProjects,
				target: { type: "organization", id: org.id },
			});
			inviteEmail = "";
		} catch (e) {
			alert(`Could not invite member: ${(e as Error).message}`);
		}
		inviting = false;
	}
	let resendingInviteId: string | null = $state(null);
	let cancelingInviteId: string | null = $state(null);
	let changingInviteRoleOf: string | null = $state(null);

	async function changeInviteRole(invitationId: string, role: InviteRole) {
		changingInviteRoleOf = invitationId;
		try {
			await changeInvitationRole({ invitationId, role });
		} catch (e) {
			alert(`Could not change invite role: ${(e as Error).message}`);
		}
		await getOrg(page.params.organization!).refresh();
		changingInviteRoleOf = null;
	}

	async function setInviteCreatesProjects(invitationId: string, canCreateProjects: boolean) {
		changingInviteRoleOf = invitationId;
		try {
			await setInvitationCanCreateProjects({ invitationId, canCreateProjects });
		} catch (e) {
			alert(`Could not change it: ${(e as Error).message}`);
		}
		await getOrg(page.params.organization!).refresh();
		changingInviteRoleOf = null;
	}

	async function resendInvite(invite: { id: string }) {
		resendingInviteId = invite.id;
		try {
			await resendInvitation(invite.id);
		} catch (e) {
			alert(`Could not resend invite: ${(e as Error).message}`);
		}
		resendingInviteId = null;
	}

	async function revokeInvite(invitationId: string) {
		cancelingInviteId = invitationId;
		try {
			await cancelInvitation(invitationId);
		} catch (e) {
			alert(`Could not revoke invite: ${(e as Error).message}`);
		}
		await getOrg(page.params.organization!).refresh();
		cancelingInviteId = null;
	}
</script>

<PageMeta
	title="{org.name} members"
	description="Manage the members and invitations of {org.name}."
/>

{#snippet sortHeader(key: MemberSortKey, label: string, title?: string)}
	{@const active = sort.key === key}
	<!-- Like the project and timeline tables: the chevron only on the column it is sorted by -->
	<th aria-sort={active ? (sort.direction === "asc" ? "ascending" : "descending") : "none"} {title}>
		<button
			type="button"
			class="flex cursor-pointer items-center gap-1 select-none hover:text-base-content"
			onclick={() => (sort = nextSort(sort, key))}
		>
			{label}
			{#if active}
				{#if sort.direction === "asc"}
					<ChevronUp size={15} />
				{:else}
					<ChevronDown size={15} />
				{/if}
			{/if}
		</button>
	</th>
{/snippet}

<div class="flex flex-col gap-4 p-6">
	<h2 class="text-base font-semibold">All Members</h2>
	<label class="input w-full sm:w-72">
		<Search class="size-4 opacity-60" aria-hidden="true" />
		<input
			class="min-w-0 grow border-0 bg-transparent p-0 shadow-none focus:ring-0"
			type="search"
			placeholder="Search members"
			aria-label="Search members by name or e-mail"
			bind:value={query}
		/>
	</label>

	<div class="overflow-x-auto rounded-box bg-base-100 shadow">
		<table class="table w-full">
			<thead>
				<tr>
					{@render sortHeader("name", "Name")}
					{@render sortHeader("email", "Email")}
					{@render sortHeader("role", "Role")}
					{@render sortHeader("createProjects", CREATE_PROJECTS_LABEL, CREATE_PROJECTS_DESCRIPTION)}
					<th></th>
				</tr>
			</thead>
			<tbody>
				{#each members as member (member.id)}
					<tr>
						<td>
							<span class="flex items-center gap-2">
								<Avatar name={member.user.name} hue={userHue(member.user.id)} size="lg" />
								{member.user.name}
							</span>
						</td>
						<td>{member.user.email}</td>
						<td>
							<OrgRoleMenu
								role={member.role}
								options={member.assignableRoles}
								name={member.user.name}
								busy={changingRoleOf === member.id}
								onrole={(role) => changeRole(member.id, role)}
							/>
						</td>
						<td>
							<CreateProjectsToggle
								role={member.role}
								checked={member.canCreateProjects}
								canChange={member.canChangeCreateProjects}
								name={member.user.name}
								busy={changingRoleOf === member.id}
								onchange={(value) => setCreateProjects(member.id, value)}
							/>
						</td>
						<td>
							<div class="flex justify-end gap-1">
								{#if member.canViewGrants}
									<button
										class="btn btn-ghost btn-xs"
										onclick={() =>
											grantsModal?.open(member.id, member.user.name, member.id === org.myMemberId)}
									>
										Access
									</button>
								{/if}
								{#if member.canRemove}
									<button
										class="btn btn-ghost text-error btn-xs"
										onclick={() => remove(member)}
										disabled={removingMemberId !== null}
									>
										Remove
										{#if removingMemberId === member.id}
											<span class="loading loading-xs loading-spinner"></span>
										{/if}
									</button>
								{/if}
							</div>
						</td>
					</tr>
				{:else}
					<tr>
						<td colspan="5" class="text-center text-base-content/70">
							No members match “{query.trim()}”
						</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>

	{#if org.canSeeInvitations}
		<div class="flex items-center gap-2">
			<!-- Managers see the invitations into their projects, without the form for the organization -->
			<h2 class="text-base font-semibold">
				{org.canInviteToOrg ? "Invite by E-Mail" : "Pending invitations"}
			</h2>
			{#if org.canInviteToOrg}<GuideButton guide="invite-team" />{/if}
		</div>
		<div class="overflow-x-auto rounded-box bg-base-100 shadow">
			{#if org.canInviteToOrg}
				<div class="m-3 flex gap-3" data-guide="invite-team/invite">
					<input
						type="email"
						placeholder="name@example.com"
						class="input-bordered input w-full"
						bind:value={inviteEmail}
					/>
					<div data-guide="invite-team/roles" class="flex shrink-0 items-center gap-4 self-center">
						<OrgRoleMenu
							role={inviteRole}
							options={org.inviteRoles}
							name="the invited person"
							busy={inviting}
							onrole={(role) => (inviteRole = role as InviteRole)}
						/>
						{#if inviteRole === OrgRole.MEMBER}
							<label
								class="flex cursor-pointer items-center gap-2 text-sm whitespace-nowrap"
								title={CREATE_PROJECTS_DESCRIPTION}
							>
								<input
									type="checkbox"
									class="toggle toggle-primary toggle-sm"
									bind:checked={inviteCreatesProjects}
									disabled={inviting}
								/>
								{CREATE_PROJECTS_LABEL}
							</label>
						{/if}
					</div>
					<button class="btn btn-primary" onclick={inviteMember} disabled={inviting}>
						Invite
						{#if inviting}
							<span class="loading loading-spinner"></span>
						{/if}
					</button>
				</div>
			{/if}
			<table class="table w-full">
				<thead>
					<tr>
						<th>Pending invite</th>
						<th>Role</th>
						<th title={CREATE_PROJECTS_DESCRIPTION}>{CREATE_PROJECTS_LABEL}</th>
						<th>Sent</th>
						<th></th>
					</tr>
				</thead>
				<tbody>
					{#each org.invitations as invite (invite.id)}
						<tr>
							<td>{invite.email}</td>
							<td>
								<OrgRoleMenu
									role={invite.role}
									options={invite.canUpdate ? org.inviteRoles : []}
									name={invite.email}
									busy={changingInviteRoleOf === invite.id}
									onrole={(role) => changeInviteRole(invite.id, role as InviteRole)}
								/>
							</td>
							<td>
								<CreateProjectsToggle
									role={invite.role}
									checked={invite.canCreateProjects}
									canChange={invite.canChangeCreateProjects}
									name={invite.email}
									busy={changingInviteRoleOf === invite.id}
									onchange={(value) => setInviteCreatesProjects(invite.id, value)}
								/>
							</td>
							<td>{new Date(invite.createdAt).toLocaleString()}</td>
							<td>
								<div class="flex">
									{#if invite.canResend}
										<button
											class="btn btn-ghost btn-sm"
											onclick={() => resendInvite(invite)}
											disabled={!!resendingInviteId || !!cancelingInviteId}
										>
											Resend {#if resendingInviteId === invite.id}
												<span class="loading loading-spinner"></span>
											{/if}
										</button>
									{/if}
									{#if invite.canDelete}
										<button
											class="btn btn-error btn-sm"
											onclick={() => revokeInvite(invite.id)}
											disabled={!!resendingInviteId || !!cancelingInviteId}
										>
											Revoke
											{#if cancelingInviteId === invite.id}
												<span class="loading loading-spinner"></span>
											{/if}
										</button>
									{/if}
								</div>
							</td>
						</tr>
					{:else}
						<tr>
							<td colspan="5" class="text-center text-base-content/70"> No pending invites </td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	{/if}

	{#if org.canManageInviteLinks}
		<h2 class="text-base font-semibold">Invite links</h2>
		<p class="text-sm text-base-content/70">
			Anyone with a link joins with its role. Members who already joined keep their own settings.
		</p>
		<div data-guide="invite-team/links">
			{#if inviteLinksLoaded}<InviteLinks target={orgTarget} />{/if}
		</div>
	{/if}
</div>

<MemberGrantsModal bind:this={grantsModal} />
<LowerOwnRoleDialog bind:this={lowerOwnRoleDialog} onconfirm={lowerOwnRole} />
