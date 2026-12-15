<script lang="ts">
	// The access overview of one member: every project, timeline and export shared with them, as a
	// tree by project, with the role of each grant. Where a whole project or timeline is shared, it
	// says so ("Whole project") and nothing below it needs a role; otherwise the project and timeline
	// are only the way to what is shared inside ("2 items"). Roles change and access is taken back
	// right in the tree, where the user may manage the grant, and a whole project or timeline can be
	// limited to some timelines or exports in it. docs/plans/access-list.md
	import X from "@lucide/svelte/icons/x";
	import FolderOpen from "@lucide/svelte/icons/folder-open";
	import Film from "@lucide/svelte/icons/film";
	import FileVideoCamera from "@lucide/svelte/icons/file-video-camera";
	import Search from "@lucide/svelte/icons/search";
	import type { GrantRole } from "@postpin-io/shared/db/enums";
	import { resolve } from "$app/paths";
	import Avatar from "#lib/components/user/Avatar.svelte";
	import GrantRoleMenu from "#lib/components/sharing/GrantRoleMenu.svelte";
	import LimitGrant, { type KeptPlace } from "#lib/components/sharing/LimitGrant.svelte";
	import LowerOwnAccessDialog, {
		type OwnAccessChange,
	} from "#lib/components/sharing/LowerOwnAccessDialog.svelte";
	import { itemCount } from "#lib/access.ts";
	import { remoteErrorMessage } from "#lib/remote-error.ts";
	import {
		CREATE_PROJECTS_LABEL,
		GRANT_ROLE_LABELS,
		GRANT_ROLES,
		isLowerGrantRole,
		ORG_ROLE_LABELS,
	} from "#lib/roles.ts";
	import {
		getMemberGrants,
		limitGrant,
		removeGrant,
		removeGrants,
		setGrantRole,
		type MemberAccessProject,
		type MemberGrant,
	} from "#lib/components/sharing/grants.remote.ts";

	let dialog: HTMLDialogElement | null = null;
	let lowerOwnAccess: LowerOwnAccessDialog | null = null;
	/** isYou: your own access, where taking something away is asked first (LowerOwnAccessDialog) */
	let member = $state<{ id: string; name: string; isYou: boolean } | null>(null);

	export function open(id: string, name: string, isYou = false) {
		member = { id, name, isYou };
		search = "";
		message = null;
		confirmRemoveAll = false;
		limiting = null;
		dialog?.showModal();
	}

	const access = $derived(member ? getMemberGrants(member.id) : undefined);
	const data = $derived(access?.current);

	/** Every grant in the tree, for the summary and "Remove all access" */
	const allGrants = $derived(
		data?.projects.flatMap((p) => [
			...(p.grant ? [p.grant] : []),
			...p.timelines.flatMap((t) => [
				...(t.grant ? [t.grant] : []),
				...t.exports.map((e) => e.grant),
			]),
		]) ?? [],
	);
	/** How many have each role, in the order of the roles: "Editor 1 · Reviewer 3" */
	const roleCounts = $derived(
		GRANT_ROLES.map((role) => ({
			role,
			count: allGrants.filter((g) => g.role === role).length,
		})).filter((r) => r.count > 0),
	);
	const canRemoveAll = $derived(allGrants.length > 0 && allGrants.every((g) => g.canEdit));

	const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

	/** Shared places inside a project that isn't shared as a whole: "3 items" */
	const itemsIn = (p: MemberAccessProject) =>
		p.timelines.reduce((n, t) => n + (t.grant ? 1 : 0) + t.exports.length, 0);

	/** The search only shows up where the tree gets long */
	const SEARCH_FROM = 8;
	let search = $state("");
	const projects = $derived.by(() => {
		const all = data?.projects ?? [];
		const q = search.trim().toLocaleLowerCase();
		if (!q) return all;
		const hit = (name: string) => name.toLocaleLowerCase().includes(q);
		// A project shows whole when it or anything in it matches: the way down stays readable
		return all.filter(
			(p) =>
				hit(p.name) || p.timelines.some((t) => hit(t.name) || t.exports.some((e) => hit(e.name))),
		);
	});

	let busyId = $state<string | null>(null);
	let message = $state<{ text: string; error: boolean } | null>(null);
	let confirmRemoveAll = $state(false);
	/** The whole project or timeline whose places inside are being picked (its grant id) */
	let limiting = $state<string | null>(null);

	async function run(id: string, action: () => Promise<unknown>) {
		busyId = id;
		message = null;
		try {
			await action();
			await access?.refresh();
		} catch (e) {
			message = { text: remoteErrorMessage(e), error: true };
		}
		busyId = null;
	}

	/** Your own access: asks first, always, since only an admin can give it back. True to go on */
	async function confirmOwn(change: OwnAccessChange) {
		if (!member?.isYou) return true;
		return (await lowerOwnAccess?.ask(change)) ?? false;
	}

	async function changeRole(grant: MemberGrant, role: GrantRole, where: string) {
		if (
			isLowerGrantRole(role, grant.role) &&
			!(await confirmOwn({ kind: "role", from: grant.role, to: role, where }))
		)
			return;
		await run(grant.id, () => setGrantRole({ grant: { type: "member", id: grant.id }, role }));
	}

	async function remove(grant: MemberGrant, where: string) {
		if (!(await confirmOwn({ kind: "remove", where }))) return;
		await run(grant.id, () => removeGrant(grant.id));
	}

	/** Limits a whole project or timeline to some timelines or exports in it */
	async function limit(
		grant: MemberGrant,
		keep: KeptPlace[],
		total: number,
		child: "timeline" | "export",
		where: string,
	) {
		const name = data?.member.name;
		const type = child === "timeline" ? "project" : "timeline";
		if (!(await confirmOwn({ kind: "limit", where, type }))) return;
		await run(grant.id, async () => {
			await limitGrant({ grant: { type: "member", id: grant.id }, keep });
			limiting = null;
			message = { text: `${name} now sees ${keep.length} of ${total} ${child}s.`, error: false };
		});
	}

	async function removeAll() {
		const name = data?.member.name;
		if (!(await confirmOwn({ kind: "remove", where: `all ${allGrants.length} places` }))) return;
		await run("all", async () => {
			await removeGrants(allGrants.map((g) => ({ type: "member" as const, id: g.id })));
			confirmRemoveAll = false;
			message = { text: `Removed all access of ${name}.`, error: false };
		});
	}

	const projectHref = (project: string) => resolve("/(root)/projects/[project]", { project });
	const timelineHref = (project: string, timeline: string) =>
		resolve("/(root)/projects/[project]/timelines/[timeline]/exports", { project, timeline });
	const exportHref = (project: string, timeline: string, exp: string) =>
		resolve("/(root)/projects/[project]/timelines/[timeline]/exports/[export]", {
			project,
			timeline,
			export: exp,
		});
</script>

{#snippet role(
	grant: MemberGrant,
	scope: string | null,
	child: "timeline" | "export" | null,
	where: string,
)}
	<div class="flex shrink-0 items-center gap-2">
		{#if scope}
			<span class="hidden text-xs text-base-content/50 sm:inline">{scope}</span>
		{/if}
		<GrantRoleMenu
			role={grant.role}
			name={data?.member.name ?? ""}
			canEdit={grant.canEdit}
			busy={busyId === grant.id || busyId === "all"}
			readonlyTitle="Shared by someone else: only they or an admin can change it"
			onchange={(r) => changeRole(grant, r, where)}
			onremove={() => remove(grant, where)}
			onlimit={child ? () => (limiting = grant.id) : undefined}
			limitLabel={child ? `Limit to some ${child}s…` : undefined}
		/>
	</div>
{/snippet}

{#snippet limiter(grant: MemberGrant, child: "timeline" | "export", where: string)}
	{#if limiting === grant.id}
		<div class="px-3 pb-2">
			<LimitGrant
				grant={{ type: "member", id: grant.id }}
				name={data?.member.name ?? ""}
				busy={busyId !== null}
				working={busyId === grant.id}
				oncancel={() => (limiting = null)}
				onsubmit={(keep, total) => limit(grant, keep, total, child, where)}
			/>
		</div>
	{/if}
{/snippet}

{#snippet place(Icon: typeof FolderOpen, name: string, href: string, faded: boolean)}
	<a
		{href}
		class="flex min-w-0 items-center gap-2 hover:underline {faded
			? 'text-base-content/60'
			: 'font-medium'}"
		title={name}
		onclick={() => dialog?.close()}
	>
		<Icon class="size-4 shrink-0 {faded ? 'opacity-60' : 'opacity-80'}" aria-hidden="true" />
		<span class="truncate">{name}</span>
	</a>
{/snippet}

<!-- Phones: a sheet from the bottom, like the access list (dvh: iOS counts the address bar into vh) -->
<dialog
	class="modal modal-bottom sm:modal-middle"
	bind:this={dialog}
	onclose={() => (member = null)}
>
	<div class="modal-box flex max-h-[90dvh] flex-col gap-4 sm:max-w-2xl">
		<header class="flex items-start gap-3">
			{#if data}
				<Avatar image={data.member.image} name={data.member.name} hue={data.member.hue} size="xl" />
			{/if}
			<div class="flex min-w-0 flex-1 flex-col gap-1">
				<h3 class="truncate text-lg leading-6 font-bold">
					Access of {data?.member.name ?? member?.name}
				</h3>
				{#if data}
					<p class="text-sm text-base-content/60">
						{ORG_ROLE_LABELS[data.member.role]} ·
						{data.member.canCreateProjects ? CREATE_PROJECTS_LABEL : "Can't create projects"}
					</p>
				{/if}
			</div>
			<button
				type="button"
				class="btn btn-square btn-ghost btn-sm"
				aria-label="Close"
				onclick={() => dialog?.close()}
			>
				<X class="size-4" />
			</button>
		</header>

		{#if access?.error}
			<p class="text-sm text-error">Could not load access: {remoteErrorMessage(access.error)}</p>
		{:else if !data}
			<span class="loading loading-spinner"></span>
		{:else if data.projects.length === 0}
			<div
				class="rounded-box border border-dashed border-base-300 p-6 text-center text-sm text-base-content/60"
			>
				<p>{data.member.name} has no access to any project you can see.</p>
				<p class="mt-1 text-xs">
					Give them access with “Access” in the menu of a project, timeline or export.
				</p>
			</div>
		{:else}
			<!-- What it adds up to -->
			<div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
				<span class="text-base-content/70">
					{plural(allGrants.length, "place")} in {plural(data.projects.length, "project")}
				</span>
				<span class="flex flex-wrap gap-1">
					{#each roleCounts as r (r.role)}
						<span class="badge badge-ghost badge-sm">{GRANT_ROLE_LABELS[r.role]} {r.count}</span>
					{/each}
				</span>
			</div>

			{#if data.projects.length >= SEARCH_FROM}
				<label class="input w-full input-sm">
					<Search class="size-4 opacity-50" />
					<input
						type="search"
						placeholder="Search projects, timelines, exports"
						bind:value={search}
					/>
				</label>
			{/if}

			<ul class="-mx-1 flex min-h-0 flex-col gap-2 overflow-y-auto px-1">
				{#each projects as p (p.id)}
					<li class="rounded-box border border-base-300">
						<div class="flex min-h-11 items-center justify-between gap-3 px-3 py-1.5">
							{@render place(FolderOpen, p.name, projectHref(p.id), false)}
							{#if p.grant}
								{@render role(p.grant, "Whole project", "timeline", p.name)}
							{:else}
								<span class="shrink-0 text-xs text-base-content/50">{itemCount(itemsIn(p))}</span>
							{/if}
						</div>
						{#if p.grant}{@render limiter(p.grant, "timeline", p.name)}{/if}
						{#if p.timelines.length}
							<ul class="flex flex-col border-t border-base-300 py-1">
								{#each p.timelines as t (t.id)}
									<li>
										<div class="flex min-h-9 items-center justify-between gap-3 py-1 pr-3 pl-8">
											{@render place(Film, t.name, timelineHref(p.id, t.id), !t.grant)}
											{#if t.grant}
												{@render role(t.grant, "Whole timeline", "export", t.name)}
											{/if}
										</div>
										{#if t.grant}{@render limiter(t.grant, "export", t.name)}{/if}
										{#each t.exports as e (e.id)}
											<div class="flex min-h-9 items-center justify-between gap-3 py-1 pr-3 pl-14">
												{@render place(
													FileVideoCamera,
													e.name,
													exportHref(p.id, t.id, e.id),
													false,
												)}
												{@render role(e.grant, null, null, e.name)}
											</div>
										{/each}
									</li>
								{/each}
							</ul>
						{/if}
					</li>
				{:else}
					<li class="py-2 text-sm text-base-content/60">Nothing matches.</li>
				{/each}
			</ul>
		{/if}

		{#if message}
			<p class="text-sm {message.error ? 'text-error' : 'text-success'}" role="status">
				{message.text}
			</p>
		{/if}

		<footer class="flex flex-wrap items-center justify-between gap-2">
			{#if canRemoveAll}
				{#if confirmRemoveAll}
					<div class="flex flex-wrap items-center gap-2">
						<span class="text-sm">Remove access to all {allGrants.length}?</span>
						<button
							type="button"
							class="btn btn-error btn-sm"
							disabled={busyId !== null}
							onclick={removeAll}
						>
							{#if busyId === "all"}<span class="loading loading-xs loading-spinner"></span>{/if}
							Remove all
						</button>
						<button
							type="button"
							class="btn btn-ghost btn-sm"
							onclick={() => (confirmRemoveAll = false)}
						>
							Cancel
						</button>
					</div>
				{:else}
					<button
						type="button"
						class="btn btn-ghost text-error btn-sm"
						disabled={busyId !== null}
						onclick={() => (confirmRemoveAll = true)}
					>
						Remove all access
					</button>
				{/if}
			{:else}
				<span></span>
			{/if}
			<button type="button" class="btn btn-sm" onclick={() => dialog?.close()}>Close</button>
		</footer>
	</div>
	<form method="dialog" class="modal-backdrop"><button>close</button></form>
</dialog>

<!-- Outside the dialog above, opened on top of it -->
<LowerOwnAccessDialog bind:this={lowerOwnAccess} />
