<script module lang="ts">
	import { ALL_MARKERS, type SyncMode, type SyncScope } from "../sync";

	export interface PreviewAnswer {
		apply: boolean;
		/** keys of the rows to apply (DiffRow.key), only rows in the filter */
		selected: Set<string>;
		/** the filter the user set, for applyPush / applyPull */
		scope: SyncScope;
	}

	// The mode and filter the user picked last, for the next preview while the plugin runs
	let lastMode: SyncMode = "add";
	let lastScope: SyncScope = ALL_MARKERS;
	// Whether the filter was unfolded last
	let lastFilterOpen = false;

	/** The filter the user applied last, for a sync that shows no preview (only links to refresh) */
	export function rememberedScope(): SyncScope {
		return lastScope;
	}
</script>

<script lang="ts">
	import Archive from "@lucide/svelte/icons/archive";
	import ChevronDown from "@lucide/svelte/icons/chevron-down";
	import Circle from "@lucide/svelte/icons/circle";
	import CircleCheckBig from "@lucide/svelte/icons/circle-check-big";
	import Funnel from "@lucide/svelte/icons/funnel";
	import Minus from "@lucide/svelte/icons/minus";
	import Pencil from "@lucide/svelte/icons/pencil";
	import Plus from "@lucide/svelte/icons/plus";
	import { formatTimecode } from "@postpin-io/shared/logic/timecode";
	import {
		inScope,
		isFiltered,
		previewCategories,
		selectionFor,
		type DiffRow,
		type SyncPreview,
	} from "../sync";
	import HostLogo from "./HostLogo.svelte";
	import { hostInfo } from "./hosts";
	import PostPinLogo from "./PostPinLogo.svelte";

	// A compact diff of what a sync changes on its target, before it runs. Two modes: "Add & update"
	// writes the new and changed markers, "Match" makes the target exactly like the source, which
	// also deletes and brings back deleted markers. Left: what comes in (+, ✎), right: what goes
	// away (−), one line per marker sorted by timecode. Clicking a line includes or leaves out that
	// marker. A filter (categories, open or closed) hides the markers outside it, they aren't
	// applied; a marker is in it when it is on one of the two sides (see inScope). The selection
	// covers all lines, so the clicks survive changing the filter, but only the visible ones apply.
	// show() resolves with the answer; closing the dialog cancels.
	let dialog: HTMLDialogElement | null = null;
	let preview = $state<SyncPreview | null>(null);
	let mode = $state<SyncMode>("add");
	let scope = $state<SyncScope>(ALL_MARKERS);
	let filterOpen = $state(false);
	let selected = $state<Set<string>>(new Set());
	let resolve: ((answer: PreviewAnswer) => void) | null = null;

	export function show(p: SyncPreview): Promise<PreviewAnswer> {
		preview = p;
		scope = lastScope;
		filterOpen = lastFilterOpen;
		setMode(p.removals.length + p.restores.length ? lastMode : "add");
		dialog?.showModal();
		return new Promise((r) => (resolve = r));
	}

	function setMode(next: SyncMode) {
		mode = next;
		if (preview) selected = selectionFor(preview, next);
	}

	function toggle(row: DiffRow) {
		const next = new Set(selected);
		if (!next.delete(row.key)) next.add(row.key);
		selected = next;
	}

	// Clicking a category while all are shown shows only it; clicking the last shown one shows all
	function toggleCategory(name: string) {
		const key = name.toLowerCase();
		const next = new Set(scope.categories ?? []);
		if (scope.categories === null) next.add(key);
		else if (!next.delete(key)) next.add(key);
		scope = { ...scope, categories: next.size ? next : null };
	}

	function answer(apply: boolean) {
		if (apply && preview && preview.removals.length + preview.restores.length) lastMode = mode;
		if (apply) lastScope = scope;
		lastFilterOpen = filterOpen;
		const keys = new Set(lines.filter((r) => selected.has(r.key)).map((r) => r.key));
		resolve?.({ apply, selected: apply ? keys : new Set(), scope });
		resolve = null;
		dialog?.close();
	}

	const hostLabel = $derived(preview ? hostInfo(preview.hostName).displayName : "");
	const targetLabel = $derived(preview?.target === "nle" ? hostLabel : "PostPin");
	const sourceLabel = $derived(preview?.target === "nle" ? "PostPin" : hostLabel);
	// The modes only differ when something was deleted on one side
	const hasModes = $derived(!!preview && preview.removals.length + preview.restores.length > 0);
	const filtered = $derived(isFiltered(scope));
	const lines = $derived(
		preview
			? [...preview.rows, ...preview.restores, ...preview.removals]
					.filter((r) => inScope(r.sides, scope))
					.toSorted((a, b) => a.frame - b.frame)
			: [],
	);
	// The preview's categories, plus the ones a remembered filter names that this one lacks (with 0
	// lines), so the filter can always be seen and undone
	const categories = $derived.by(() => {
		if (!preview) return [];
		const found = previewCategories(preview);
		const known = new Set(found.map((c) => c.name.toLowerCase()));
		const missing = [...(scope.categories ?? [])].filter((key) => !known.has(key));
		return [...found, ...missing.map((name) => ({ name, rows: 0 }))];
	});
	// Everything is always there, so the user sees what the dialog can do; what changes nothing
	// right now is greyed out and says why. aria-disabled instead of disabled, so the reason still
	// shows as tooltip.
	const categoriesUseless = $derived(categories.length <= 1 && scope.categories === null);
	// How many lines each status shows (in the category filter), a line counts for both when its
	// sides differ
	const statusRows = $derived.by(() => {
		const rows = preview ? [...preview.rows, ...preview.removals, ...preview.restores] : [];
		const inCategories = rows.filter((r) => inScope(r.sides, { ...scope, status: null }));
		const count = (status: "open" | "resolved") =>
			inCategories.filter((r) => inScope(r.sides, { ...scope, status })).length;
		return { all: inCategories.length, open: count("open"), resolved: count("resolved") };
	});
	// What the folded filter says it's set to
	const filterSummary = $derived.by(() => {
		const parts: string[] = [];
		if (scope.categories) {
			const names = categories
				.filter((c) => scope.categories?.has(c.name.toLowerCase()))
				.map((c) => c.name || "No category");
			parts.push(names.length > 2 ? `${names.length} categories` : names.join(", "));
		}
		if (scope.status) parts.push(scope.status === "open" ? "Open" : "Done");
		return parts.join(" · ");
	});
	// The right column: deleted, and done markers taken out of the program
	const leaving = (row: DiffRow) => row.kind === "remove" || row.kind === "done";
	const incoming = $derived(lines.filter((r) => !leaving(r)));
	const outgoing = $derived(lines.filter(leaving));
	// Taking a done marker out deletes nothing (it stays in PostPin), so it's applied, not deleted
	const writing = $derived(lines.filter((r) => r.kind !== "remove" && selected.has(r.key)).length);
	const deleting = $derived(lines.filter((r) => r.kind === "remove" && selected.has(r.key)).length);
	const applyLabel = $derived(
		writing && deleting
			? `Apply ${writing} · delete ${deleting}`
			: deleting
				? `Delete ${deleting}`
				: `Apply ${writing}`,
	);

	const UNAVAILABLE = "cursor-not-allowed opacity-40";

	const categoryOn = (name: string) =>
		scope.categories === null || scope.categories.has(name.toLowerCase());

	function timecode(frame: number) {
		if (!preview?.frameRate) return String(frame);
		return formatTimecode(frame, preview.frameRate);
	}

	function tooltip(row: DiffRow) {
		const what = selected.has(row.key) ? "Click to leave it out" : "Click to include it";
		return [...row.changes, what].join("\n");
	}
</script>

{#snippet cell(row: DiffRow)}
	{@const on = selected.has(row.key)}
	<button
		type="button"
		class={[
			"flex min-w-0 cursor-pointer items-center gap-1.5 rounded px-1.5 py-0.5 text-left hover:brightness-125",
			row.kind === "remove"
				? "bg-error/10"
				: row.kind === "done"
					? "bg-base-content/5"
					: row.kind === "update"
						? "bg-warning/10"
						: "bg-success/10",
			!on && "opacity-35",
		]}
		aria-pressed={on}
		title={tooltip(row)}
		onclick={() => toggle(row)}
	>
		{#if row.kind === "remove"}
			<Minus class="size-3 shrink-0 text-error" strokeWidth={3} aria-label="deleted" />
		{:else if row.kind === "done"}
			<Archive
				class="size-3 shrink-0 text-base-content/60"
				aria-label="taken out, stays in PostPin"
			/>
		{:else if row.kind === "update"}
			<Pencil class="size-3 shrink-0 text-warning" aria-label="changed" />
		{:else}
			<Plus class="size-3 shrink-0 text-success" strokeWidth={3} aria-label="new" />
		{/if}
		<span class="shrink-0 font-mono text-base-content/60">{timecode(row.frame)}</span>
		<span class={["truncate", row.kind === "remove" && on && "line-through"]}>
			{row.name || "Untitled"}
		</span>
		{#if row.sides[0]?.resolved}
			<CircleCheckBig class="size-3 shrink-0 text-success" aria-label="done" />
		{/if}
		{#if row.kind === "restore"}
			<span class="badge badge-ghost badge-xs shrink-0">was deleted</span>
		{/if}
		{#if row.takenOut && row.kind !== "done"}
			<Archive
				class="size-3 shrink-0 text-base-content/60"
				aria-label="taken out of {hostLabel}, stays in PostPin"
			/>
		{/if}
	</button>
{/snippet}

<dialog class="modal" bind:this={dialog} onclose={() => answer(false)}>
	<!-- A fixed height, so the dialog keeps its size while the filter and the lines change -->
	<div class="modal-box flex h-[min(34rem,85vh)] w-full max-w-md flex-col gap-2 p-4 text-xs">
		{#if preview}
			<div class="flex items-center gap-2">
				{#if preview.target === "nle"}
					<HostLogo hostName={preview.hostName} class="size-6 shrink-0" />
				{:else}
					<PostPinLogo class="h-5 w-6 shrink-0" />
				{/if}
				<h3 class="text-sm font-bold">To {targetLabel}</h3>
			</div>

			<div
				role="tablist"
				class="tabs tabs-box tabs-sm grid grid-cols-2"
				title={hasModes
					? undefined
					: "Nothing was deleted on either side, so both modes do the same"}
			>
				{#each [{ value: "add", label: "Add & update" }, { value: "match", label: "Match" }] as const as tab (tab.value)}
					<button
						type="button"
						role="tab"
						class={["tab", mode === tab.value && "tab-active", !hasModes && UNAVAILABLE]}
						aria-selected={mode === tab.value}
						aria-disabled={!hasModes}
						onclick={() => hasModes && setMode(tab.value)}
					>
						{tab.label}
					</button>
				{/each}
			</div>
			<p class="text-base-content/60">
				{mode === "add"
					? "New and changed markers, nothing is deleted."
					: filtered
						? `Within the filter, ${targetLabel} becomes exactly like ${sourceLabel}: also deletes, and brings back what was deleted.`
						: `${targetLabel} becomes exactly like ${sourceLabel}: also deletes, and brings back what was deleted.`}
			</p>

			<div class="flex flex-col gap-1.5 border-t border-base-content/10 pt-2">
				<div class="flex items-center gap-1">
					<button
						type="button"
						class={["btn btn-ghost btn-xs gap-1 px-1", filtered && "text-primary"]}
						aria-expanded={filterOpen}
						onclick={() => (filterOpen = !filterOpen)}
					>
						<Funnel class="size-3" fill={filtered ? "currentColor" : "none"} />
						Filter
						<ChevronDown class={["size-3 transition-transform", filterOpen && "rotate-180"]} />
					</button>
					{#if filtered}
						<span class="min-w-0 truncate text-base-content/70">{filterSummary}</span>
						<button
							type="button"
							class="btn btn-link btn-xs shrink-0"
							onclick={() => (scope = ALL_MARKERS)}
						>
							Reset
						</button>
					{/if}
				</div>

				{#if filterOpen}
					<div
						class="flex flex-wrap items-center gap-1"
						role="group"
						aria-label="Categories"
						title={categoriesUseless ? "All markers here are in one category" : undefined}
					>
						<button
							type="button"
							class={["btn btn-xs", scope.categories === null ? "btn-active" : "btn-ghost"]}
							aria-pressed={scope.categories === null}
							onclick={() => (scope = { ...scope, categories: null })}
						>
							All categories
						</button>
						{#each categories as category (category.name.toLowerCase())}
							{@const color = preview.categoryColors[category.name.toLowerCase()]}
							{@const on = scope.categories?.has(category.name.toLowerCase()) ?? false}
							<button
								type="button"
								class={[
									"btn btn-xs gap-1 font-normal",
									on ? "btn-active" : "btn-ghost",
									categoriesUseless && UNAVAILABLE,
								]}
								aria-pressed={on}
								aria-disabled={categoriesUseless}
								title={color ? undefined : "New category, created by the sync"}
								onclick={() => !categoriesUseless && toggleCategory(category.name)}
							>
								<span
									class={[
										"size-2 shrink-0 rounded-full",
										!color && "border border-base-content/50",
										!categoryOn(category.name) && "opacity-40",
									]}
									style:background-color={color}
								></span>
								{category.name || "No category"}
								<span class="text-base-content/50">{category.rows}</span>
							</button>
						{/each}
					</div>
					<!-- The same circles as in front of a marker's title in PostPin -->
					<div class="flex flex-wrap items-center gap-1" role="group" aria-label="Status">
						<button
							type="button"
							class={["btn btn-xs", scope.status === null ? "btn-active" : "btn-ghost"]}
							aria-pressed={scope.status === null}
							onclick={() => (scope = { ...scope, status: null })}
						>
							Open & done
							<span class="font-normal text-base-content/50">{statusRows.all}</span>
						</button>
						<button
							type="button"
							class={[
								"btn btn-xs gap-1",
								scope.status === "open" ? "btn-active" : "btn-ghost",
								!statusRows.open && scope.status !== "open" && UNAVAILABLE,
							]}
							aria-pressed={scope.status === "open"}
							aria-disabled={!statusRows.open && scope.status !== "open"}
							title={statusRows.open ? "Markers still open" : "No open markers in this sync"}
							onclick={() => {
								if (statusRows.open) scope = { ...scope, status: "open" };
							}}
						>
							<Circle class="size-3 text-base-content/60" />
							Open
							<span class="font-normal text-base-content/50">{statusRows.open}</span>
						</button>
						<button
							type="button"
							class={[
								"btn btn-xs gap-1",
								scope.status === "resolved" ? "btn-active" : "btn-ghost",
								!statusRows.resolved && scope.status !== "resolved" && UNAVAILABLE,
							]}
							aria-pressed={scope.status === "resolved"}
							aria-disabled={!statusRows.resolved && scope.status !== "resolved"}
							title={statusRows.resolved
								? "Markers closed as done (#Done in the program)"
								: "No done markers in this sync"}
							onclick={() => {
								if (statusRows.resolved) scope = { ...scope, status: "resolved" };
							}}
						>
							<CircleCheckBig class="size-3 text-success" />
							Done
							<span class="font-normal text-base-content/50">{statusRows.resolved}</span>
						</button>
					</div>
				{/if}
			</div>

			<div class="grid grid-cols-2 gap-x-2 border-b border-base-content/10 pb-1 font-semibold">
				<span class="text-base-content/70">Added / changed ({incoming.length})</span>
				<span class="text-base-content/70">
					{outgoing.some((r) => r.kind === "done") ? "Removed" : "Deleted"} ({outgoing.length})
				</span>
			</div>

			<!-- Takes the room that's left and scrolls -->
			<div class="min-h-0 flex-1 overflow-y-auto">
				{#if lines.length === 0}
					<p class="py-4 text-center text-base-content/60">
						No changes in this filter.
						<button type="button" class="btn btn-link btn-xs" onclick={() => (scope = ALL_MARKERS)}>
							Show all
						</button>
					</p>
				{:else}
					<div class="grid grid-cols-2 gap-x-2 gap-y-0.5">
						{#each lines as row (row.key)}
							{#if leaving(row)}
								<div></div>
								{@render cell(row)}
							{:else}
								{@render cell(row)}
								<div></div>
							{/if}
						{/each}
					</div>
				{/if}
			</div>

			{#each preview.notes as note, i (i)}
				<p class="text-base-content/60">{note}</p>
			{/each}

			<div class="flex items-center justify-end gap-2 pt-1">
				<button type="button" class="btn btn-ghost btn-sm" onclick={() => answer(false)}>
					Cancel
				</button>
				<button
					type="button"
					class="btn btn-primary btn-sm"
					disabled={writing + deleting === 0}
					onclick={() => answer(true)}
				>
					{applyLabel}
				</button>
			</div>
		{/if}
	</div>
	<form method="dialog" class="modal-backdrop"><button>close</button></form>
</dialog>
