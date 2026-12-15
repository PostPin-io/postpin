<script lang="ts">
	// The access list of one project, timeline or export: under the search field one list
	// "People", everyone with access to it first, then who sees only some items inside, then
	// invitations. Who sees only some items opens them right in their row. The search field adds
	// everyone else, or invites someone new by e-mail. docs/plans/access-list.md
	import X from "@lucide/svelte/icons/x";
	import FolderOpen from "@lucide/svelte/icons/folder-open";
	import Film from "@lucide/svelte/icons/film";
	import FileVideoCamera from "@lucide/svelte/icons/file-video-camera";
	import Settings from "@lucide/svelte/icons/settings";
	import Info from "@lucide/svelte/icons/info";
	import ChevronRight from "@lucide/svelte/icons/chevron-right";
	import { SvelteSet } from "svelte/reactivity";
	import { resolve } from "$app/paths";
	import { refreshAll } from "$app/navigation";
	import GuideButton from "#lib/components/guides/GuideButton.svelte";
	import { remoteErrorMessage, remoteErrorStatus } from "#lib/remote-error.ts";
	import { OrgRole, type GrantRole } from "@postpin-io/shared/db/enums";
	import { getSharingTarget, type SharingLevel } from "./sharing.remote";
	import {
		addGrant,
		exceptFromGrant,
		getTargetAccess,
		limitGrant,
		removeGrants,
		setGrantRole,
		type AccessItem,
		type AccessOrigin,
	} from "./grants.remote";
	import AddPeople from "./AddPeople.svelte";
	import AccessPerson, { type Confirm } from "./AccessPerson.svelte";
	import type { KeptPlace } from "./LimitGrant.svelte";
	import LowerOwnAccessDialog, { type OwnAccessChange } from "./LowerOwnAccessDialog.svelte";
	import { itemCount } from "#lib/access.ts";
	import { GRANT_ROLE_LABELS, isLowerGrantRole } from "#lib/roles.ts";
	import { matchesPerson } from "./access-search.ts";
	import {
		inviteMember,
		resendInvitation,
	} from "../../../routes/(root)/organizations/[organization]/settings/members/members.remote";

	type Place = { projectId: string; timelineId?: string; exportId?: string };
	type AccessList = Awaited<ReturnType<typeof getTargetAccess>>;
	type Person = AccessList["people"][number] | AccessList["candidates"][number];

	let dialog: HTMLDialogElement | null = null;
	let lowerOwnAccess: LowerOwnAccessDialog | null = null;
	/** The way down to the list shown: where it was opened, or an item opened from a person's row */
	let trail = $state<Place | undefined>();
	/** Whose access list is shown: trail itself, or its project or timeline ("via …") */
	let place = $state<Place | undefined>();

	/**
	 * Opens the access list of a project, with timelineId of one of its timelines, with exportId
	 * too of one export (a single version of that timeline)
	 */
	export function open(next: Place) {
		trail = next;
		show(next);
		search = "";
		if (!dialog?.open) dialog?.showModal();
	}

	/** Switches to the access list of a level on the trail */
	function show(next: Place) {
		place = next;
		message = null;
		browsing = false;
		confirm = null;
		expanded.clear();
	}

	/** The place of one level on the trail */
	function placeOf(level: SharingLevel["type"], where: Place): Place {
		if (level === "project") return { projectId: where.projectId };
		if (level === "timeline") return { projectId: where.projectId, timelineId: where.timelineId };
		return where;
	}

	const target = $derived(
		place
			? place.exportId
				? { type: "export" as const, id: place.exportId }
				: place.timelineId
					? { type: "timeline" as const, id: place.timelineId }
					: { type: "project" as const, id: place.projectId }
			: undefined,
	);

	/** Names of the whole trail, and the organization */
	const info = $derived(trail ? getSharingTarget(trail) : undefined);
	const access = $derived(target ? getTargetAccess(target) : undefined);

	let search = $state("");
	/** The suggestions under the search field are open */
	let browsing = $state(false);
	/** People whose items are open, by key: any number at once */
	const expanded = new SvelteSet<string>();
	/** The one confirmation open: widening or removing all items of one person */
	let confirm = $state<{ key: string; kind: Confirm } | null>(null);
	let busyKey = $state<string | null>(null);
	let message = $state<{ text: string; error: boolean } | null>(null);
	/** Height of the sticky header: an open person's name sticks right below it */
	let headerHeight = $state(0);

	const keyOf = (p: Person) => `${p.ref.type}:${p.ref.id}`;

	const list = $derived(access?.current);
	const people = $derived(list?.people.filter((p) => matchesPerson(p, search)) ?? []);
	/** Everyone in the organization, also pending: typing their address adds, doesn't invite */
	const knownEmails = $derived(
		list ? [...list.people, ...list.candidates].map((p) => p.email) : [],
	);

	async function run(key: string, action: () => Promise<unknown>, failed = remoteErrorMessage) {
		if (!target) return;
		busyKey = key;
		message = null;
		try {
			await action();
			// Also the faces on the cards and rows behind (AccessStack)
			await refreshAll();
		} catch (e) {
			message = { text: failed(e), error: true };
		}
		busyKey = null;
	}

	/**
	 * Asks first where you take something away from your own access (always, also where a
	 * confirmation in the row came before): only an admin can give it back. True to go on.
	 */
	async function confirmOwn(p: Person, change: OwnAccessChange) {
		if (!p.isYou) return true;
		return (await lowerOwnAccess?.ask(change)) ?? false;
	}

	/**
	 * After a change to your own access: this list is likely no longer yours to see (who lowers
	 * their own Manager role may no longer manage people here), the page behind refreshes
	 */
	function closeIfOwn(p: Person) {
		if (p.isYou && !message?.error) dialog?.close();
	}

	/** One of someone's grants here: their access to the whole place, or one of their items */
	function grantOf(p: Person, grantId: string) {
		const access = p.access;
		if (access?.kind === "direct" && access.grantId === grantId)
			return { role: access.role, where: `this ${target?.type}` };
		const item =
			access?.kind === "partial" ? access.items.find((i) => i.grantId === grantId) : null;
		return item ? { role: item.role, where: item.path.join(" › ") } : null;
	}

	function add(p: Person, role: GrantRole) {
		const where = target;
		if (!where) return;
		void run(keyOf(p), async () => {
			await addGrant({ person: p.ref, target: where, role });
			search = "";
			message = {
				text: p.pending ? `${p.name} gets access when they join.` : `${p.name} now has access.`,
				error: false,
			};
		});
	}

	function invite(email: string, grantRole: GrantRole) {
		const where = target;
		if (!where) return;
		void run(
			"invite",
			async () => {
				await inviteMember({ email, role: OrgRole.MEMBER, target: where, grantRole });
				search = "";
				message = { text: `Invited ${email}.`, error: false };
			},
			(e) => {
				const status = remoteErrorStatus(e);
				// 409: already in the org
				return status === 409
					? `${email} is already in your organization.`
					: status === 400
						? "This doesn't look like a valid e-mail address."
						: `Could not invite: ${remoteErrorMessage(e)}`;
			},
		);
	}

	/** Gives someone who sees only some items the whole thing: it replaces those items */
	function widen(p: Person, role: GrantRole) {
		const where = target;
		if (!where) return;
		const key = keyOf(p);
		void run(key, async () => {
			await addGrant({ person: p.ref, target: where, role });
			confirm = null;
			expanded.delete(key);
			message = {
				text: `${p.name} ${p.pending ? "gets" : "now has"} access to the whole ${where.type}.`,
				error: false,
			};
		});
	}

	/** Limits access to the whole place to some timelines or exports inside: their items then */
	async function limit(p: Person, keep: KeptPlace[], total: number) {
		const where = target;
		if (!where || where.type === "export" || p.access?.kind !== "direct") return;
		const grant = { type: p.ref.type, id: p.access.grantId };
		const key = keyOf(p);
		if (!(await confirmOwn(p, { kind: "limit", where: `this ${where.type}`, type: where.type })))
			return;
		await run(key, async () => {
			await limitGrant({ grant, keep });
			confirm = null;
			// What they kept, right in their row
			expanded.add(key);
			const child = where.type === "project" ? "timelines" : "exports";
			message = { text: `${p.name} now sees ${keep.length} of ${total} ${child}.`, error: false };
		});
		closeIfOwn(p);
	}

	/** Inherited access: this place taken out of it (role null), or another role here only */
	async function except(p: Person, role: GrantRole | null) {
		const where = target;
		const access = p.access;
		if (!where || where.type === "project") return;
		if (access?.kind !== "viaProject" && access?.kind !== "viaTimeline") return;
		const above = access.kind === "viaProject" ? "project" : "timeline";
		// Also at the same role: what's added further up later stays closed then
		if (
			!(await confirmOwn(p, { kind: "except", from: access.role, role, type: where.type, above }))
		)
			return;
		await run(keyOf(p), async () => {
			await exceptFromGrant({
				grant: { type: p.ref.type, id: access.grantId },
				place: where,
				role,
			});
			confirm = null;
			message = {
				text: role
					? `${p.name} is now ${GRANT_ROLE_LABELS[role]} on this ${where.type}.`
					: `${p.name} no longer has access to this ${where.type}.`,
				error: false,
			};
		});
		closeIfOwn(p);
	}

	async function remove(p: Person, grantIds: string[]) {
		const key = keyOf(p);
		const where =
			grantIds.length > 1 ? `all ${itemCount(grantIds.length)}` : grantOf(p, grantIds[0]!)?.where;
		if (!(await confirmOwn(p, { kind: "remove", where: where ?? `this ${target?.type}` }))) return;
		await run(key, async () => {
			await removeGrants(grantIds.map((id) => ({ type: p.ref.type, id })));
			confirm = null;
			if (grantIds.length > 1) message = { text: `Removed ${p.name}'s access.`, error: false };
		});
		closeIfOwn(p);
	}

	/** What they may do through one of their grants */
	async function changeRole(p: Person, grantId: string, role: GrantRole) {
		const grant = grantOf(p, grantId);
		const lower = !!grant && isLowerGrantRole(role, grant.role);
		if (
			lower &&
			!(await confirmOwn(p, { kind: "role", from: grant.role, to: role, where: grant.where }))
		)
			return;
		await run(keyOf(p), () => setGrantRole({ grant: { type: p.ref.type, id: grantId }, role }));
		if (lower) closeIfOwn(p);
	}

	function resend(p: Person) {
		void run(keyOf(p), async () => {
			await resendInvitation(p.ref.id);
			message = { text: `Sent the invitation to ${p.email} again.`, error: false };
		});
	}

	/** The access list of an item of someone's row; they stay found by the search there */
	function openItem(p: Person, item: AccessItem) {
		if (!list) return;
		const next = {
			projectId: list.projectId,
			timelineId: item.timelineId,
			exportId: item.exportId ?? undefined,
		};
		trail = next;
		show(next);
		search = p.email;
	}

	/** Where an inherited access was given (on the trail), to change it there */
	function openOrigin(p: Person, from: AccessOrigin) {
		if (!list) return;
		show(
			from.type === "project"
				? { projectId: list.projectId }
				: { projectId: list.projectId, timelineId: from.id },
		);
		search = p.email;
	}

	/** Escape closes the suggestions, then a confirmation, and only then the dialog */
	function onkeydown(event: KeyboardEvent) {
		if (event.key !== "Escape" || event.defaultPrevented) return;
		// An open role menu closes itself first
		if ((event.target as Element | null)?.closest?.(":popover-open")) return;
		if (browsing) browsing = false;
		else if (confirm) confirm = null;
		else return;
		event.preventDefault();
	}

	const TYPE_LABELS = { project: "Project", timeline: "Timeline", export: "Export" };
	const TYPE_ICONS = { project: FolderOpen, timeline: Film, export: FileVideoCamera };
	/** What access here opens up: a grant covers everything below it, also what is added later */
	const SCOPE_NOTES = {
		project: "Access here opens every timeline and export in this project, also ones added later.",
		timeline: "Access here opens every export of this timeline, also ones added later.",
		export: "Access here opens only this export, not the rest of its timeline.",
	};
</script>

<!-- Phones: a sheet from the bottom that fits the visible viewport (dvh, not vh: iOS counts the address bar into vh) -->
<dialog
	class="modal modal-bottom sm:modal-middle"
	bind:this={dialog}
	{onkeydown}
	onclose={() => {
		place = undefined;
		trail = undefined;
	}}
>
	<div class="modal-box max-h-[90dvh] pt-0 sm:min-h-[32rem] sm:max-w-3xl">
		<!-- Sticky so the close button and the search stay reachable while scrolling long lists -->
		<div
			class="sticky top-0 z-10 -mx-6 flex flex-col gap-3 bg-base-100 px-6 pt-6 pb-3"
			bind:offsetHeight={headerHeight}
		>
			<div class="flex items-start gap-2">
				<div class="flex min-w-0 flex-1 flex-col gap-1.5">
					<div class="flex flex-wrap items-center gap-2">
						<h3 class="text-lg font-bold">Access</h3>
						<GuideButton guide="project-access" />
					</div>
					<!--
						The way down to where it was opened. The level whose list is shown below stands out,
						named with its type; the others switch to their list ("via …" does the same)
					-->
					{#if info?.current && trail && target}
						{@const from = trail}
						<nav aria-label="Access to" class="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-1">
							{#each info.current.path as level, i (level.type)}
								{@const Icon = TYPE_ICONS[level.type]}
								{#if i > 0}
									<ChevronRight class="size-3.5 shrink-0 text-base-content/40" aria-hidden="true" />
								{/if}
								{#if level.type === target.type}
									<span
										class="badge max-w-full min-w-0 gap-1.5 badge-soft badge-primary"
										title="{TYPE_LABELS[level.type]}: {level.name}"
										aria-current="location"
									>
										<Icon class="size-3.5 shrink-0" />
										<span class="shrink-0 opacity-70">{TYPE_LABELS[level.type]}</span>
										<span class="max-w-56 truncate font-medium">{level.name}</span>
									</span>
								{:else if level.canGrant}
									<button
										type="button"
										class="btn max-w-full min-w-0 gap-1.5 btn-ghost px-2 font-normal text-base-content/60 btn-xs"
										title="Who has access to the whole {level.type}"
										onclick={() => show(placeOf(level.type, from))}
									>
										<Icon class="size-3.5 shrink-0" />
										<span class="max-w-40 truncate">{level.name}</span>
									</button>
								{:else}
									<span
										class="flex max-w-full min-w-0 items-center gap-1.5 px-2 text-xs text-base-content/60"
										title="{TYPE_LABELS[level.type]}: {level.name}"
									>
										<Icon class="size-3.5 shrink-0" />
										<span class="max-w-40 truncate">{level.name}</span>
									</span>
								{/if}
							{/each}
						</nav>
					{/if}
					{#if target}
						<p class="flex items-start gap-1.5 text-xs text-base-content/60">
							<Info class="mt-px size-3.5 shrink-0" aria-hidden="true" />
							{SCOPE_NOTES[target.type]}
						</p>
					{/if}
				</div>
				<button
					type="button"
					class="btn btn-square btn-ghost btn-sm"
					title="Close"
					aria-label="Close"
					onclick={() => dialog?.close()}
				>
					<X size={16} />
				</button>
			</div>
			{#if target && list}
				<AddPeople
					bind:search
					bind:open={browsing}
					candidates={list.candidates}
					{knownEmails}
					peopleMatches={search.trim() ? people.length : 0}
					{busyKey}
					mayInvite={!!info?.current?.path.find((l) => l.type === target.type)?.canInvite}
					onadd={add}
					oninvite={invite}
				/>
				{#if message}
					<p class="text-sm {message.error ? 'text-error' : 'text-success'}" role="status">
						{message.text}
					</p>
				{/if}
			{/if}
		</div>

		{#if !target}
			<!-- closed -->
		{:else if access?.error || info?.error}
			<p class="text-sm text-error">Could not load who has access to this {target.type}.</p>
		{:else if !list}
			<span class="loading loading-spinner"></span>
		{:else}
			{@const listed = list}
			<div class="flex flex-col gap-4">
				<section class="flex flex-col gap-1" data-guide="project-access/people">
					<h4 class="text-xs font-medium text-base-content/60">
						People · {search.trim()
							? `${people.length} of ${listed.people.length}`
							: listed.people.length}
					</h4>
					<ul class="flex flex-col">
						{#each people as p (keyOf(p))}
							{@const key = keyOf(p)}
							<AccessPerson
								{p}
								targetType={target.type}
								open={expanded.has(key)}
								ontoggle={() => {
									if (expanded.has(key)) {
										expanded.delete(key);
										if (confirm?.key === key) confirm = null;
									} else expanded.add(key);
								}}
								confirm={confirm?.key === key ? confirm.kind : null}
								onconfirm={(kind) => (confirm = kind ? { key, kind } : null)}
								busy={busyKey !== null}
								working={busyKey === key}
								stickyTop={headerHeight}
								onremove={(ids) => remove(p, ids)}
								onrole={(grantId, role) => changeRole(p, grantId, role)}
								onwiden={(role) => widen(p, role)}
								onlimit={(keep, total) => limit(p, keep, total)}
								onexcept={(role) => except(p, role)}
								onresend={() => resend(p)}
								onitem={(item) => openItem(p, item)}
								onorigin={(from) => openOrigin(p, from)}
							/>
						{:else}
							<li class="py-1.5 text-sm text-base-content/60">
								{search.trim() ? "Nobody in People matches." : "Nobody has access yet."}
							</li>
						{/each}
					</ul>
					{#if !search.trim() && listed.people.some((p) => p.access.kind === "partial")}
						<p class="pt-1 text-xs text-base-content/50">
							Items: they see only those timelines or exports, not the whole {target.type} nor what's
							added to it later.
						</p>
					{/if}
				</section>

				{#if info?.current}
					<a
						class="btn self-start btn-ghost btn-sm"
						href={resolve("/(root)/organizations/[organization]/settings/members", {
							organization: info.current.organizationSlug,
						})}
						onclick={() => dialog?.close()}
					>
						<Settings class="size-4" />
						Manage all members
					</a>
				{/if}
			</div>
		{/if}
	</div>
	<!-- The button is needed: tapping the backdrop submits this form, which closes the dialog -->
	<form method="dialog" class="modal-backdrop"><button>close</button></form>
</dialog>

<!-- Outside the dialog above: its Escape handling stays out of this one -->
<LowerOwnAccessDialog bind:this={lowerOwnAccess} />
