<script module lang="ts">
	/**
	 * The confirmations in a person's row: on items, widening to the whole place or removing them
	 * all; on access to the whole place, limiting it to some places inside; on inherited access,
	 * taking this place out of it or giving it another role here
	 */
	export type Confirm = "widen" | "removeAll" | "limit" | "exclude" | "override";
</script>

<script lang="ts">
	// One person in the access list: who they are, and at the right the role they have here. Who
	// sees only some items inside gets "3 items ›" instead: it opens their items right under them
	// (several people can be open at once), each with its path, its role and the way to its own
	// access list, and the two ways to change them all at once. Access to the whole place can be
	// limited to some places inside; inherited access changed for this place only (the grant above
	// is split up then). docs/plans/access-list.md
	import ChevronRight from "@lucide/svelte/icons/chevron-right";
	import Film from "@lucide/svelte/icons/film";
	import FileVideoCamera from "@lucide/svelte/icons/file-video-camera";
	import Mail from "@lucide/svelte/icons/mail";
	import Plus from "@lucide/svelte/icons/plus";
	import TriangleAlert from "@lucide/svelte/icons/triangle-alert";
	import { tick } from "svelte";
	import Avatar from "#lib/components/user/Avatar.svelte";
	import { itemCount } from "#lib/access.ts";
	import type { GrantRole } from "@postpin-io/shared/db/enums";
	import {
		GRANT_ROLE_LABELS,
		GRANT_ROLES,
		higherGrantRole,
		ORG_ROLE_LABELS,
		suggestedGrantRole,
	} from "#lib/roles.ts";
	import type { AccessItem, AccessOrigin, getTargetAccess } from "./grants.remote";
	import GrantRoleMenu from "./GrantRoleMenu.svelte";
	import LimitGrant, { type KeptPlace } from "./LimitGrant.svelte";

	type Person = Awaited<ReturnType<typeof getTargetAccess>>["people"][number];

	interface Props {
		p: Person;
		/** What the list is of: "Give project access" */
		targetType: "project" | "timeline" | "export";
		/** Their items are shown */
		open: boolean;
		ontoggle: () => void;
		/** The confirmation open in their row, if any (one in the whole dialog) */
		confirm: Confirm | null;
		onconfirm: (kind: Confirm | null) => void;
		/** An action of the dialog is running, this one's in this row */
		busy: boolean;
		working: boolean;
		/** Height of the dialog's sticky header: an open row's name stays visible right under it */
		stickyTop: number;
		onremove: (grantIds: string[]) => void;
		/** Changes the role of one of their grants */
		onrole: (grantId: string, role: GrantRole) => void;
		onwiden: (role: GrantRole) => void;
		/** Limits their access to the whole place to some places inside */
		onlimit: (keep: KeptPlace[], total: number) => void;
		/** Takes this place out of their inherited access (null), or gives it another role here */
		onexcept: (role: GrantRole | null) => void;
		onresend: () => void;
		/** Opens the access list of an item, or of where the access comes from */
		onitem: (item: AccessItem) => void;
		onorigin: (from: AccessOrigin) => void;
	}
	let {
		p,
		targetType,
		open,
		ontoggle,
		confirm,
		onconfirm,
		busy,
		working,
		stickyTop,
		onremove,
		onrole,
		onwiden,
		onlimit,
		onexcept,
		onresend,
		onitem,
		onorigin,
	}: Props = $props();

	const uid = $props.id();
	let row = $state<HTMLElement>();
	let confirmBox = $state<HTMLElement>();

	const items = $derived(p.access.kind === "partial" ? p.access.items : []);
	const allRemovable = $derived(items.length > 0 && items.every((i) => i.canRemove));
	/** Role of the access to the whole thing, picked in the confirmation */
	let widenRole = $state<GrantRole>("REVIEWER");
	/** Role on this place only, picked in the menu of inherited access */
	let overrideRole = $state<GrantRole>("REVIEWER");

	async function toggle() {
		const opening = !open;
		ontoggle();
		if (!opening) return;
		// Their items in view, the name above them too (scroll-margin: below the sticky header)
		await tick();
		row?.scrollIntoView({ block: "nearest", behavior: "smooth" });
	}

	function ask(kind: Confirm) {
		// What they have in their items already, at most
		widenRole =
			items.reduce<GrantRole | null>((top, i) => higherGrantRole(top, i.role), null) ??
			suggestedGrantRole(p);
		onconfirm(kind);
	}

	// A confirmation opens with its first control focused, for the keyboard
	$effect(() => {
		if (!confirm || !confirmBox) return;
		confirmBox.querySelector<HTMLElement>("select, .btn-primary, .btn-error")?.focus();
	});

	const ITEM_ICONS = { timeline: Film, export: FileVideoCamera };
	const LATER = {
		project: "every timeline and export added to this project later",
		timeline: "every export added to this timeline later",
		export: "",
	};
	const inheritedTitle = (from: AccessOrigin) =>
		`Given on the whole ${from.type} ${from.name}${from.canOpen ? ": change it there" : ""}`;
	/** What lies inside a project or timeline, for "Limit to some timelines…" */
	const CHILD = { project: "timeline", timeline: "export" } as const;
</script>

<li
	bind:this={row}
	class="flex flex-col"
	style:scroll-margin-top="{stickyTop}px"
	style:scroll-margin-bottom="1rem"
>
	<div
		class="flex items-center gap-2 py-1.5 {open ? 'sticky z-[1] bg-base-100' : ''}"
		style:top={open ? `${stickyTop}px` : undefined}
	>
		<span class="flex">
			{#if p.pending}
				<Avatar name={p.email} variant="invitation" size="lg" />
			{:else}
				<Avatar image={p.image} name={p.name} hue={p.hue} size="lg" />
			{/if}
		</span>
		<div class="min-w-0 flex-1">
			<p class="truncate text-sm">
				{p.name}{#if p.isYou}&nbsp;<span class="text-base-content/60">(you)</span>{/if}
			</p>
			<p class="flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs text-base-content/60">
				{#if p.pending}
					<span class="flex items-center gap-1 {p.pending.expired ? 'text-warning' : ''}">
						<Mail class="size-3 shrink-0" aria-hidden="true" />
						{p.pending.expired ? "Invitation expired" : "Invited"}
					</span>
					{#if p.pending.canResend}
						<span aria-hidden="true">·</span>
						<button type="button" class="link link-hover" disabled={busy} onclick={onresend}
							>Resend</button
						>
					{/if}
				{/if}
				{#if p.access.kind === "viaProject" || p.access.kind === "viaTimeline"}
					{@const from = p.access.from}
					{#if p.pending}<span aria-hidden="true">·</span>{/if}
					<span class="min-w-0 truncate">
						via
						{#if from.canOpen}
							<button
								type="button"
								class="link link-hover"
								title="Show who has access to the whole {from.type}"
								onclick={() => onorigin(from)}>{from.name}</button
							>
						{:else}
							{from.name}
						{/if}
					</span>
				{:else if !p.pending}
					<span class="min-w-0 truncate">{p.email}</span>
				{/if}
			</p>
		</div>

		{#if p.access.kind === "orgWide"}
			<span
				class="shrink-0 px-2 text-xs text-base-content/60"
				title="Owners and admins see every project">{ORG_ROLE_LABELS[p.role]}</span
			>
		{:else if p.access.kind === "direct"}
			{@const grantId = p.access.grantId}
			<GrantRoleMenu
				role={p.access.role}
				name={p.name}
				canEdit={p.access.canRemove}
				{busy}
				onchange={(role) => onrole(grantId, role)}
				onremove={() => onremove([grantId])}
				onlimit={targetType === "export" ? undefined : () => onconfirm("limit")}
				limitLabel={targetType === "export" ? undefined : `Limit to some ${CHILD[targetType]}s…`}
				readonlyTitle="Only who gave this access, or an admin, can change it"
			/>
		{:else if p.access.kind === "partial"}
			<button
				type="button"
				class="btn shrink-0 gap-0.5 btn-ghost px-2 font-normal btn-xs"
				aria-expanded={open}
				aria-controls="access-items-{uid}"
				title="Sees only {itemCount(items.length)} in this {targetType}, not the whole {targetType}"
				onclick={toggle}
			>
				{itemCount(items.length)}
				<ChevronRight
					class="size-3.5 opacity-60 transition-transform {open ? 'rotate-90' : ''}"
					aria-hidden="true"
				/>
			</button>
		{:else}
			<!-- Inherited: the role where it was given. Changing it here splits the grant above -->
			{@const from = p.access.from}
			<GrantRoleMenu
				role={p.access.role}
				name={p.name}
				canEdit={p.access.canEdit}
				{busy}
				note="Given on the whole {from.type} {from.name}. A role picked here applies to this {targetType} only."
				onchange={(role) => {
					overrideRole = role;
					onconfirm("override");
				}}
				removeLabel="Remove from this {targetType}"
				onremove={() => onconfirm("exclude")}
				readonlyTitle={inheritedTitle(from)}
			/>
		{/if}
	</div>

	{#if confirm === "limit" && p.access.kind === "direct"}
		<div class="ml-2.5 border-l-2 border-base-300 pl-4">
			<LimitGrant
				grant={{ type: p.ref.type, id: p.access.grantId }}
				name={p.name}
				{busy}
				{working}
				oncancel={() => onconfirm(null)}
				onsubmit={onlimit}
			/>
		</div>
	{:else if (confirm === "exclude" || confirm === "override") && (p.access.kind === "viaProject" || p.access.kind === "viaTimeline")}
		{@const { from, rest, role } = p.access}
		<div
			bind:this={confirmBox}
			class="mb-1 ml-2.5 flex flex-col gap-2 rounded-box bg-base-200 p-3"
			role="group"
			aria-label={confirm === "exclude"
				? `Remove ${p.name} from this ${targetType}`
				: `Make ${p.name} ${GRANT_ROLE_LABELS[overrideRole]} on this ${targetType}`}
		>
			<p class="text-sm">
				{#if confirm === "exclude"}
					Remove {p.name} from this {targetType}?
				{:else}
					Make {p.name} {GRANT_ROLE_LABELS[overrideRole]} on this {targetType} only?
				{/if}
			</p>
			<p class="flex items-start gap-1.5 text-xs text-base-content/70">
				<TriangleAlert class="mt-px size-3.5 shrink-0 text-warning" aria-hidden="true" />
				<span>
					{#if confirm === "exclude" && rest === 0}
						There's nothing else in {from.type} {from.name}: this removes their access to it.
					{:else if rest === 0}
						Their access to the whole {from.type}
						{from.name} becomes access to this {targetType}
						only: what's added to the {from.type} later stays closed to them.
					{:else}
						Their access to the whole {from.type}
						{from.name} is split up: they keep the other {itemCount(rest)} in it as {GRANT_ROLE_LABELS[
							role
						]}, but what's added to the {from.type} later stays closed to them.
					{/if}
				</span>
			</p>
			{#if confirm === "exclude" && rest === 0 && p.pending}
				<p class="text-xs text-base-content/70">
					If that's all they were invited for, the invitation is canceled.
				</p>
			{/if}
			<div class="flex justify-end gap-2">
				<button
					type="button"
					class="btn btn-ghost btn-sm"
					disabled={working}
					onclick={() => onconfirm(null)}>Cancel</button
				>
				<button
					type="button"
					class="btn btn-sm {confirm === 'exclude' ? 'btn-error' : 'btn-primary'}"
					disabled={busy}
					onclick={() => onexcept(confirm === "exclude" ? null : overrideRole)}
				>
					{#if working}<span class="loading loading-xs loading-spinner"></span>{/if}
					{confirm === "exclude"
						? `Remove from ${targetType}`
						: `Make ${GRANT_ROLE_LABELS[overrideRole]}`}
				</button>
			</div>
		</div>
	{/if}

	{#if open && p.access.kind === "partial"}
		<div
			id="access-items-{uid}"
			class="mb-2 ml-2.5 flex flex-col gap-1 border-l-2 border-base-300 pl-4"
			role="group"
			aria-label="What {p.name} sees in this {targetType}"
		>
			<ul class="flex flex-col">
				{#each items as item (item.grantId)}
					{@const Icon = ITEM_ICONS[item.type]}
					<li class="flex items-start gap-2 py-1">
						<Icon class="mt-0.5 size-4 shrink-0 text-base-content/50" aria-hidden="true" />
						<button
							type="button"
							class="min-w-0 flex-1 text-left text-sm break-words hover:underline"
							title="Show who has access to this {item.type}"
							onclick={() => onitem(item)}
						>
							{#each item.path as part, i (i)}
								{#if i > 0}<span class="text-base-content/40">&ensp;›&ensp;</span>{/if}{part}
							{/each}
						</button>
						<GrantRoleMenu
							role={item.role}
							name={p.name}
							canEdit={item.canRemove}
							{busy}
							onchange={(role) => onrole(item.grantId, role)}
							onremove={() => onremove([item.grantId])}
							readonlyTitle="Only who gave this access, or an admin, can change it"
						/>
					</li>
				{/each}
			</ul>

			{#if !confirm}
				<div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 pb-1">
					<button
						type="button"
						class="btn gap-1 btn-ghost px-2 btn-xs"
						disabled={busy}
						onclick={() => ask("widen")}
					>
						<Plus class="size-3.5" aria-hidden="true" />
						Give {targetType} access
					</button>
					{#if allRemovable}
						<button
							type="button"
							class="btn btn-ghost px-2 text-error btn-xs"
							disabled={busy}
							onclick={() => ask("removeAll")}
						>
							Remove access to all {itemCount(items.length)}
						</button>
					{/if}
				</div>
			{:else}
				<div
					bind:this={confirmBox}
					class="mb-1 flex flex-col gap-2 rounded-box bg-base-200 p-3"
					role="group"
					aria-label={confirm === "widen"
						? `Give ${p.name} access to the whole ${targetType}`
						: `Remove ${p.name}'s access to all items`}
				>
					{#if confirm === "widen"}
						<div class="flex flex-wrap items-center gap-2 text-sm">
							<span>Give {p.name} access to the whole {targetType} as</span>
							<select
								class="select w-auto select-sm"
								aria-label="Role"
								bind:value={widenRole}
								disabled={busy}
							>
								{#each GRANT_ROLES as role (role)}
									<option value={role}>{GRANT_ROLE_LABELS[role]}</option>
								{/each}
							</select>
						</div>
						<p class="flex items-start gap-1.5 text-xs text-base-content/70">
							<TriangleAlert class="mt-px size-3.5 shrink-0 text-warning" aria-hidden="true" />
							<span>
								Replaces their access to the {itemCount(items.length)} above, and also opens {LATER[
									targetType
								]}.
							</span>
						</p>
					{:else}
						<p class="text-sm">
							Remove {p.name}'s access to all {itemCount(items.length)} in this {targetType}?
						</p>
						{#if p.pending}
							<p class="text-xs text-base-content/70">
								If that's all they were invited for, the invitation is canceled.
							</p>
						{/if}
					{/if}
					<div class="flex justify-end gap-2">
						<button
							type="button"
							class="btn btn-ghost btn-sm"
							disabled={working}
							onclick={() => onconfirm(null)}>Cancel</button
						>
						{#if confirm === "widen"}
							<button
								type="button"
								class="btn btn-primary btn-sm"
								disabled={busy}
								onclick={() => onwiden(widenRole)}
							>
								{#if working}<span class="loading loading-xs loading-spinner"></span>{/if}
								Give {targetType} access
							</button>
						{:else}
							<button
								type="button"
								class="btn btn-error btn-sm"
								disabled={busy}
								onclick={() => onremove(items.map((i) => i.grantId))}
							>
								{#if working}<span class="loading loading-xs loading-spinner"></span>{/if}
								Remove access
							</button>
						{/if}
					</div>
				</div>
			{/if}
		</div>
	{/if}
</li>
