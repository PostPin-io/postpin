<script lang="ts">
	// The access list of one project, timeline or export: everyone who can open it and how, and
	// everyone else in the organization to add with one click. Members and people invited by e-mail
	// who haven't joined yet alike: those get their access when they join. One search field filters
	// both lists; an unknown e-mail address in it invites someone new.
	// docs/plans/access-list.md
	import X from "@lucide/svelte/icons/x";
	import FolderOpen from "@lucide/svelte/icons/folder-open";
	import Film from "@lucide/svelte/icons/film";
	import FileVideoCamera from "@lucide/svelte/icons/file-video-camera";
	import Settings from "@lucide/svelte/icons/settings";
	import Lock from "@lucide/svelte/icons/lock";
	import Info from "@lucide/svelte/icons/info";
	import ChevronRight from "@lucide/svelte/icons/chevron-right";
	import { resolve } from "$app/paths";
	import { refreshAll } from "$app/navigation";
	import GuideButton from "#lib/components/guides/GuideButton.svelte";
	import Avatar from "#lib/components/user/Avatar.svelte";
	import { remoteErrorMessage } from "#lib/remote-error.ts";
	import { ROLE_LABELS } from "#lib/roles.ts";
	import { matchesSearch } from "#lib/search.ts";
	import { partialLabel } from "#lib/access.ts";
	import { getSharingTarget, type SharingLevel } from "./sharing.remote";
	import { addGrant, getTargetAccess, removeGrant, removeInvitationGrant } from "./grants.remote";
	import AddPeople from "./AddPeople.svelte";
	import { resendInvitation } from "../../../routes/(root)/organizations/[organization]/settings/members/members.remote";

	type Place = { projectId: string; timelineId?: string; exportId?: string };
	type Person = Awaited<ReturnType<typeof getTargetAccess>>["candidates"][number];

	/** How many people "No access yet" lists before "Show N more" */
	const ADD_LIMIT = 8;

	let dialog: HTMLDialogElement | null = null;
	/** Where the dialog was opened: the breadcrumbs at the top lead down to it */
	let trail = $state<Place | undefined>();
	/** Whose access list is shown: trail itself, or its project or timeline ("via project") */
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
		showAll = false;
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
	let showAll = $state(false);
	let busyKey = $state<string | null>(null);
	let message = $state<{ text: string; error: boolean } | null>(null);

	const query = $derived(search.trim().toLowerCase());
	const matches = (p: { name: string; email: string }) =>
		!query || matchesSearch(p.name, query) || matchesSearch(p.email, query);
	const keyOf = (p: Person) => `${p.ref.type}:${p.ref.id}`;

	const list = $derived(access?.current);
	const withAccess = $derived(list?.withAccess.filter(matches) ?? []);
	// Who sees only some timelines or exports is in the list above, with an Add of their own
	const othersCount = $derived(list?.candidates.filter((p) => !p.access).length ?? 0);
	const others = $derived(list?.candidates.filter((p) => !p.access && matches(p)) ?? []);
	// A "Show 1 more" line takes as much room as that one person
	const shownOthers = $derived(
		showAll || query || others.length <= ADD_LIMIT + 1 ? others : others.slice(0, ADD_LIMIT),
	);
	/** Enter in the search field adds them: the only one left to add */
	const single = $derived.by(() => {
		const addable = list?.candidates.filter(matches) ?? [];
		return query && addable.length === 1 ? addable[0]! : null;
	});
	/** Everyone in the organization, also pending: typing their address adds, doesn't invite */
	const knownEmails = $derived(
		list ? [...list.withAccess, ...list.candidates].map((p) => p.email) : [],
	);

	async function run(key: string, action: () => Promise<unknown>) {
		const where = target;
		if (!where) return;
		busyKey = key;
		message = null;
		try {
			await action();
			// Also the faces on the cards and rows behind (AccessStack)
			await refreshAll();
		} catch (e) {
			message = { text: remoteErrorMessage(e), error: true };
		}
		busyKey = null;
	}

	function add(p: Person) {
		const where = target;
		if (!where) return;
		void run(keyOf(p), async () => {
			await addGrant({ person: p.ref, target: where });
			search = "";
			message = {
				text: p.pending ? `${p.name} gets access when they join.` : `${p.name} now has access.`,
				error: false,
			};
		});
	}

	function remove(p: Person, grantId: string) {
		void run(keyOf(p), () =>
			p.ref.type === "member" ? removeGrant(grantId) : removeInvitationGrant(grantId),
		);
	}

	function resend(p: Person) {
		void run(keyOf(p), async () => {
			await resendInvitation(p.ref.id);
			message = { text: `Sent the invitation to ${p.email} again.`, error: false };
		});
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

<!--
	One person: avatar, name, and a second line with their e-mail (members) or the state of their
	invitation (pending). muted: no access yet, faded with a grey avatar until they're added
-->
{#snippet person(p: Person, detail?: string, muted = false)}
	<span class="flex {muted ? 'opacity-50 grayscale' : ''}">
		{#if p.pending}
			<Avatar name={p.email} variant="invitation" size="lg" />
		{:else}
			<Avatar name={p.name} hue={p.hue} size="lg" />
		{/if}
	</span>
	<div class="min-w-0 flex-1">
		<p class="truncate text-sm {muted ? 'text-base-content/60' : ''}">
			{p.name}{#if p.isYou}&nbsp;<span class="text-base-content/60">(you)</span>{/if}
		</p>
		<p class="flex min-w-0 items-center gap-1.5 text-xs text-base-content/60">
			{#if p.pending}
				<span class="badge badge-xs {p.pending.expired ? 'badge-warning' : 'badge-ghost'}">
					{p.pending.expired ? "Invitation expired" : "Invited"}
				</span>
				{#if p.pending.canResend}
					<button
						type="button"
						class="link link-hover"
						disabled={busyKey !== null}
						onclick={() => resend(p)}>Resend</button
					>
				{/if}
			{:else}
				<span class="truncate">{p.email}</span>
			{/if}
			{#if detail}<span class="truncate">·&ensp;{detail}</span>{/if}
		</p>
	</div>
{/snippet}

{#snippet addButton(p: Person, title?: string)}
	<button
		type="button"
		class="btn btn-outline btn-primary btn-xs"
		{title}
		disabled={busyKey !== null}
		onclick={() => add(p)}
	>
		{#if busyKey === keyOf(p)}<span class="loading loading-xs loading-spinner"></span>{/if}
		Add
	</button>
{/snippet}

<!-- Phones: a sheet from the bottom that fits the visible viewport (dvh, not vh: iOS counts the address bar into vh) -->
<dialog
	class="modal modal-bottom sm:modal-middle"
	bind:this={dialog}
	onclose={() => {
		place = undefined;
		trail = undefined;
	}}
>
	<div class="modal-box max-h-[90dvh] pt-0 sm:min-h-[32rem] sm:max-w-xl">
		<!-- Sticky so the close button and the search stay reachable while scrolling long lists -->
		<div class="sticky top-0 z-10 -mx-6 flex flex-col gap-3 bg-base-100 px-6 pt-6 pb-3">
			<div class="flex items-start gap-2">
				<div class="flex min-w-0 flex-1 flex-col gap-1.5">
					<div class="flex items-center gap-2">
						<h3 class="text-lg font-bold">Access</h3>
						<GuideButton guide="project-access" />
					</div>
					<!--
						The way down to where it was opened. The level whose list is shown below stands out,
						named with its type; the others switch to their list ("via project" does the same)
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
										<span class="truncate font-medium">{level.name}</span>
									</span>
								{:else if level.canGrant}
									<button
										type="button"
										class="btn max-w-full min-w-0 gap-1.5 btn-ghost px-2 font-normal text-base-content/60 btn-xs"
										title="Who has access to the whole {level.type}"
										onclick={() => show(placeOf(level.type, from))}
									>
										<Icon class="size-3.5 shrink-0" />
										<span class="truncate">{level.name}</span>
									</button>
								{:else}
									<span
										class="flex max-w-full min-w-0 items-center gap-1.5 px-2 text-xs text-base-content/60"
										title="{TYPE_LABELS[level.type]}: {level.name}"
									>
										<Icon class="size-3.5 shrink-0" />
										<span class="truncate">{level.name}</span>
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
					{target}
					bind:search
					{knownEmails}
					{single}
					onadd={() => single && add(single)}
				/>
				{#if message}
					<p class="text-sm {message.error ? 'text-error' : 'text-success'}">{message.text}</p>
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
			<div class="flex flex-col gap-4">
				<section class="flex flex-col gap-1" data-guide="project-access/grants">
					<h4 class="text-xs font-medium text-base-content/60">
						People with access · {list.withAccess.length}
					</h4>
					<ul class="flex flex-col">
						{#each withAccess as p (keyOf(p))}
							<li class="flex items-center gap-2 py-1.5">
								{@render person(
									p,
									p.access.kind === "partial" && target.type !== "export"
										? partialLabel(target.type, p.access, list.partOf)
										: undefined,
								)}
								<span class="text-xs text-base-content/60">{ROLE_LABELS[p.role]}</span>
								<div
									class="flex w-24 shrink-0 items-center justify-end text-xs text-base-content/60"
								>
									{#if p.access.kind === "orgWide"}
										<span title="Owners and admins see every project">all projects</span>
									{:else if p.access.kind === "viaProject"}
										<button
											type="button"
											class="link link-hover"
											title="Given on the whole project: change it there"
											onclick={() => show({ projectId: list.projectId })}>via project</button
										>
									{:else if p.access.kind === "viaTimeline"}
										<button
											type="button"
											class="link link-hover"
											title="Given on the whole timeline: change it there"
											onclick={() =>
												show({ projectId: list.projectId, timelineId: list.timelineId! })}
											>via timeline</button
										>
									{:else if p.access.kind === "partial"}
										{@render addButton(
											p,
											`Only ${[...p.access.timelines, ...p.access.exports].join(", ")}. Give ${p.name} the whole ${target.type}`,
										)}
									{:else if p.canRemove}
										{@const grantId = p.access.grantId}
										<button
											type="button"
											class="btn btn-ghost text-error btn-xs"
											title={p.pending
												? "Takes back their access here. If it was all they were invited for, the invitation is canceled"
												: undefined}
											disabled={busyKey !== null}
											onclick={() => remove(p, grantId)}
										>
											{#if busyKey === keyOf(p)}<span class="loading loading-xs loading-spinner"
												></span>{/if}
											Remove
										</button>
									{/if}
								</div>
							</li>
						{/each}

						{#if query && withAccess.length === 0}
							<li class="py-1.5 text-sm text-base-content/60">Nobody with access matches.</li>
						{/if}
					</ul>
				</section>

				<!-- Outside the list above: a dashed frame around who can't open it yet -->
				<section
					class="flex flex-col gap-1 rounded-box border border-dashed border-base-content/20 bg-base-200/40 px-3 pt-2.5 pb-1.5"
					data-guide="project-access/others"
				>
					<div class="flex items-center gap-1.5 text-xs text-base-content/60">
						<Lock class="size-3.5 shrink-0" />
						<h4 class="font-medium">No access yet · {othersCount}</h4>
						<span class="max-sm:hidden">— Add opens this {target.type} to them</span>
					</div>
					<ul class="flex flex-col">
						{#each shownOthers as p (keyOf(p))}
							<li class="flex items-center gap-2 py-1.5">
								{@render person(p, undefined, true)}
								<span class="text-xs text-base-content/40">{ROLE_LABELS[p.role]}</span>
								<div class="flex w-24 shrink-0 justify-end">
									{@render addButton(
										p,
										p.pending ? "They get it when they accept the invitation" : undefined,
									)}
								</div>
							</li>
						{:else}
							<li class="py-1.5 text-sm text-base-content/60">
								{query
									? "Nobody else matches."
									: "Everyone in your organization has access already."}
							</li>
						{/each}
					</ul>
					{#if shownOthers.length < others.length}
						<button
							type="button"
							class="btn self-start btn-ghost btn-xs"
							onclick={() => (showAll = true)}
						>
							Show {others.length - shownOthers.length} more
						</button>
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
