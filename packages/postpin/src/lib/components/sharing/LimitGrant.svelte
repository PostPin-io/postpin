<script module lang="ts">
	import type { GrantRole } from "@postpin-io/shared/db/enums";

	/** A timeline or export they keep, with its role */
	export type KeptPlace = { type: "timeline" | "export"; id: string; role: GrantRole };
</script>

<script lang="ts">
	// Limits someone's access to a whole project (or timeline) to some timelines (or exports) in it:
	// a checkbox and a role for each, at first all kept at the role they have. Their grant is split
	// into those (limitGrant): what's added to the project or timeline later stays closed to them.
	// Used in the access list and on the members page. docs/plans/access-list.md
	import Film from "@lucide/svelte/icons/film";
	import FileVideoCamera from "@lucide/svelte/icons/file-video-camera";
	import TriangleAlert from "@lucide/svelte/icons/triangle-alert";
	import { SvelteMap } from "svelte/reactivity";
	import { GRANT_ROLE_LABELS, GRANT_ROLES } from "#lib/roles.ts";
	import { remoteErrorMessage } from "#lib/remote-error.ts";
	import { getGrantPlaces } from "./grants.remote";

	interface Props {
		/** The grant on the whole project or timeline */
		grant: { type: "member" | "invitation"; id: string };
		/** Whose access it is */
		name: string;
		/** An action is running somewhere, this one here */
		busy: boolean;
		working: boolean;
		oncancel: () => void;
		/** What they keep, and of how many places in all (for the message) */
		onsubmit: (keep: KeptPlace[], total: number) => void;
	}
	let { grant, name, busy, working, oncancel, onsubmit }: Props = $props();

	const places = $derived(getGrantPlaces(grant));
	const data = $derived(places.current);

	/** Changed by hand: the role kept there, null where it is taken out. Others keep their role */
	const choices = new SvelteMap<string, GrantRole | null>();
	const roleOf = (id: string) => (choices.has(id) ? choices.get(id)! : (data?.role ?? null));

	const CHILD = { project: "timeline", timeline: "export" } as const;
	const child = $derived(data ? CHILD[data.type] : "item");
	const kept = $derived(
		data?.items.flatMap((i): KeptPlace[] => {
			const role = roleOf(i.id);
			return role ? [{ type: i.type, id: i.id, role }] : [];
		}) ?? [],
	);
	const allKept = $derived(!!data && kept.length === data.items.length);

	function toggleAll() {
		if (!data) return;
		for (const i of data.items) choices.set(i.id, allKept ? null : (roleOf(i.id) ?? data.role));
	}

	let box = $state<HTMLElement>();
	let focused = false;
	// Opens with the first checkbox focused, for the keyboard (once: not again on a refresh)
	$effect(() => {
		if (!data || !box || focused) return;
		focused = true;
		box.querySelector<HTMLElement>("input[type=checkbox], .btn")?.focus();
	});
</script>

<div
	bind:this={box}
	class="mb-1 flex flex-col gap-2 rounded-box bg-base-200 p-3"
	role="group"
	aria-label="Limit {name}'s access to some {child}s"
>
	{#if places.error}
		<p class="text-sm text-error">
			Could not load the {child}s: {remoteErrorMessage(places.error)}
		</p>
	{:else if !data}
		<span class="loading loading-sm loading-spinner"></span>
	{:else if data.items.length === 0}
		<p class="text-sm">There are no {child}s in {data.name} yet.</p>
	{:else}
		<div class="flex flex-wrap items-center justify-between gap-2">
			<p class="text-sm">What {name} keeps in {data.name}:</p>
			<button type="button" class="link text-xs link-hover" disabled={busy} onclick={toggleAll}>
				{allKept ? "None" : "All"}
			</button>
		</div>
		<ul class="-mx-1 flex max-h-64 flex-col overflow-y-auto px-1">
			{#each data.items as item (item.id)}
				{@const role = roleOf(item.id)}
				{@const Icon = item.type === "timeline" ? Film : FileVideoCamera}
				<li class="flex items-center gap-2 py-1">
					<label class="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-sm">
						<input
							type="checkbox"
							class="checkbox checkbox-sm"
							checked={role !== null}
							disabled={busy}
							onchange={(e) => choices.set(item.id, e.currentTarget.checked ? data.role : null)}
						/>
						<Icon class="size-4 shrink-0 text-base-content/50" aria-hidden="true" />
						<span class="truncate {role ? '' : 'text-base-content/50 line-through'}"
							>{item.name}</span
						>
					</label>
					<select
						class="select w-auto shrink-0 select-xs"
						aria-label="Role on {item.name}"
						value={role ?? data.role}
						disabled={busy || role === null}
						onchange={(e) => choices.set(item.id, e.currentTarget.value as GrantRole)}
					>
						{#each GRANT_ROLES as r (r)}
							<option value={r}>{GRANT_ROLE_LABELS[r]}</option>
						{/each}
					</select>
				</li>
			{/each}
		</ul>
		<p class="flex items-start gap-1.5 text-xs text-base-content/70">
			<TriangleAlert class="mt-px size-3.5 shrink-0 text-warning" aria-hidden="true" />
			<span>
				Replaces their access to the whole {data.type}: {child}s added to it later stay closed to
				them.
			</span>
		</p>
	{/if}
	<div class="flex flex-wrap items-center justify-end gap-2">
		{#if data?.items.length && kept.length === 0}
			<span class="mr-auto text-xs text-base-content/60"
				>Keep at least one, or remove their access.</span
			>
		{/if}
		<button type="button" class="btn btn-ghost btn-sm" disabled={working} onclick={oncancel}
			>Cancel</button
		>
		{#if data?.items.length}
			<button
				type="button"
				class="btn btn-primary btn-sm"
				disabled={busy || kept.length === 0}
				onclick={() => onsubmit(kept, data.items.length)}
			>
				{#if working}<span class="loading loading-xs loading-spinner"></span>{/if}
				Keep {kept.length} of {data.items.length}
			</button>
		{/if}
	</div>
</div>
