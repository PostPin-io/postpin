<script lang="ts">
	import ArrowLeft from "@lucide/svelte/icons/arrow-left";
	import ArrowLeftRight from "@lucide/svelte/icons/arrow-left-right";
	import ArrowRight from "@lucide/svelte/icons/arrow-right";
	import ChevronRight from "@lucide/svelte/icons/chevron-right";
	import ExternalLink from "@lucide/svelte/icons/external-link";
	import Upload from "@lucide/svelte/icons/upload";
	import History from "@lucide/svelte/icons/history";
	import Minus from "@lucide/svelte/icons/minus";
	import Pencil from "@lucide/svelte/icons/pencil";
	import Plus from "@lucide/svelte/icons/plus";
	import RotateCcw from "@lucide/svelte/icons/rotate-ccw";
	import Trash2 from "@lucide/svelte/icons/trash-2";
	import X from "@lucide/svelte/icons/x";
	import { tick } from "svelte";
	import type { ColorPalette } from "../bridge";
	import { errorMessage } from "../errors";
	import { getBridges } from "./context";
	import type { HistoryDetails, MarkerSetEntry, TimelineHistory } from "../history";
	import HistoryChanges from "./HistoryChanges.svelte";
	import HostLogo from "./HostLogo.svelte";
	import PostPinLogo from "./PostPinLogo.svelte";
	import {
		changeLabels,
		historyDays,
		historyDetails,
		type HistoryEntry,
		type HistoryFilter,
	} from "./markerHistory";

	interface Props {
		timelineName: string | null;
		hostLabel: string;
		palette: ColorPalette;
		load: () => Promise<TimelineHistory>;
		loadDetails: (set: MarkerSetEntry) => Promise<HistoryDetails>;
		onRestore: (set: MarkerSetEntry) => void;
	}

	let { timelineName, hostLabel, palette, load, loadDetails, onRestore }: Props = $props();

	const { host } = getBridges();
	const icons = {
		PUSH: ArrowRight,
		PULL: ArrowLeft,
		BOTH: ArrowLeftRight,
		CLEAR: Trash2,
		RESTORE: RotateCcw,
	};
	const shortTitles = {
		CLEAR: "Cleared",
		RESTORE: "Restored",
	};
	const changeIcons = { added: Plus, updated: Pencil, removed: Minus };
	let dialog: HTMLDialogElement;
	let backButton = $state<HTMLButtonElement>();
	let list: HTMLDivElement;
	let scroller = $state<HTMLDivElement>();
	let actions = $state<HTMLDivElement>();
	let selected = $state<HistoryEntry | null>(null);
	let filter = $state<HistoryFilter>("all");
	let confirming = $state(false);
	let entries = $state.raw<Promise<TimelineHistory>>();
	let changes = $state.raw<Promise<HistoryDetails>>();
	let previousButton: HTMLButtonElement;
	let scrollTop = 0;

	export function open() {
		selected = null;
		confirming = false;
		changes = undefined;
		entries = load();
		dialog.showModal();
	}

	async function view(entry: HistoryEntry, kind: HistoryFilter, button: HTMLButtonElement) {
		previousButton = button;
		scrollTop = list.scrollTop;
		selected = entry;
		filter = kind;
		changes = loadDetails(entry.set);
		await tick();
		backButton?.focus({ preventScroll: true });
	}

	async function back() {
		selected = null;
		changes = undefined;
		confirming = false;
		await tick();
		list.scrollTop = scrollTop;
		previousButton.focus({ preventScroll: true });
	}

	function filterBy(kind: HistoryFilter) {
		filter = kind;
		confirming = false;
		if (scroller) scroller.scrollTop = 0;
	}

	async function confirmRestore(value: boolean) {
		confirming = value;
		await tick();
		// Put keyboard focus on Cancel first, never on a destructive confirmation.
		actions?.querySelector("button")?.focus({ preventScroll: true });
		actions?.scrollIntoView({ block: "nearest" });
	}

	function cancel(event: Event) {
		if (!selected) return;
		event.preventDefault();
		if (confirming) void confirmRestore(false);
		else void back();
	}
</script>

{#snippet chips(entry: HistoryEntry, inList: boolean)}
	{#each entry.counts as { kind, count } (kind)}
		{@const ChangeIcon = changeIcons[kind]}
		{@const label = `${count} ${changeLabels[kind]}`}
		<button
			type="button"
			class={[
				"change rounded-md px-1.5 py-1 text-xs whitespace-nowrap hover:ring-1 ring-inset cursor-pointer",
				!inList && filter === kind && "ring-1 ring-inset",
			]}
			data-kind={kind}
			aria-label={label}
			title={inList ? label : undefined}
			aria-pressed={inList ? undefined : filter === kind}
			onclick={(e) => (inList ? view(entry, kind, e.currentTarget) : filterBy(kind))}
		>
			<span class="full">{label}</span>
			{#if inList}
				<span class="compact items-center gap-0.5"><ChangeIcon size={11} />{count}</span>
			{/if}
		</button>
	{/each}
{/snippet}

{#snippet restore(entry: HistoryEntry)}
	{@const details = historyDetails(entry.set)}
	<div bind:this={actions} class="mt-2 shrink-0 border-t border-base-content/10 pt-3 text-xs">
		{#if details.unavailable}
			<p class="text-base-content/65">{details.unavailable}</p>
		{:else if confirming}
			<p class="mb-2 rounded-lg bg-warning/15 p-2 leading-relaxed">
				Restore all markers in <strong>{details.target}</strong> to just before
				<strong>{entry.timestamp}</strong>? This replaces later changes, including markers hidden by
				filters.
			</p>
			<div class="flex justify-end gap-2">
				<button type="button" class="btn btn-sm" onclick={() => confirmRestore(false)}
					>Cancel</button
				>
				<button
					type="button"
					class="btn btn-primary btn-sm"
					onclick={() => {
						dialog.close();
						onRestore(entry.set);
					}}>Restore</button
				>
			</div>
		{:else}
			<div class="flex justify-end">
				<button type="button" class="btn btn-sm font-medium" onclick={() => confirmRestore(true)}>
					<RotateCcw size={14} /> Restore to before {entry.time}…
				</button>
			</div>
		{/if}
	</div>
{/snippet}

<dialog
	class="modal"
	bind:this={dialog}
	aria-labelledby="history-title"
	oncancel={cancel}
	onclose={() => {
		changes = undefined;
		selected = null;
		entries = undefined;
	}}
>
	<div
		class="modal-box @container/history flex h-[min(38rem,calc(100dvh-2rem))] max-w-lg flex-col overflow-y-auto p-4 text-sm"
	>
		<div class="flex shrink-0 items-center gap-3 border-b border-base-content/10 pb-4">
			{#if selected}
				<button
					bind:this={backButton}
					type="button"
					class="btn btn-ghost btn-sm btn-square"
					aria-label="Back to history"
					onclick={back}
				>
					<ArrowLeft size={17} />
				</button>
			{:else}
				<History size={20} class="shrink-0" />
			{/if}
			<div class="min-w-0 flex-1">
				<h3 id="history-title" class="text-base font-bold">
					{selected?.title ?? "History"}
				</h3>
				{#if selected}
					<p
						class="line-clamp-2 text-xs text-base-content/65 wrap-anywhere"
						title={selected.set.createdBy?.name}
					>
						{[selected.timestamp, selected.set.createdBy?.name].filter(Boolean).join(" · ")}
					</p>
				{:else}
					<p class="truncate text-xs text-base-content/65" title={timelineName ?? undefined}>
						{timelineName ?? "No timeline open"} · {hostLabel}
					</p>
				{/if}
			</div>
			<button
				type="button"
				class="btn btn-ghost btn-sm btn-square"
				aria-label="Close"
				onclick={() => dialog.close()}
			>
				<X size={17} />
			</button>
		</div>

		<!-- Keep the list mounted so Back can return to the same button and scroll position. -->
		<div bind:this={list} class="min-h-0 overflow-y-auto" class:hidden={!!selected}>
			{#await entries}
				{@render loading()}
			{:then history}
				{#if history?.uploads === null}
					<p class="pt-3 text-xs text-base-content/70" role="status">Uploads couldn’t be loaded.</p>
				{/if}
				{#each historyDays(history?.sets ?? [], history?.uploads ?? []) as day (day.label)}
					<h4
						class="mt-6 mb-1 px-1 text-[11px] font-semibold tracking-widest text-base-content/65 uppercase first:mt-4 @xs/history:px-2"
					>
						{day.label}
					</h4>
					<ul class="divide-y divide-base-content/5">
						{#each day.entries as entry (`${entry.kind}-${entry.id}`)}
							<li
								class="relative flex items-center gap-2 px-1 py-3 hover:bg-base-content/5 @xs/history:gap-3 @xs/history:px-2"
							>
								<time
									datetime={entry.createdAt}
									title={entry.timestamp}
									class="shrink-0 text-xs whitespace-nowrap text-base-content/65 tabular-nums"
									>{entry.time}</time
								>
								{#if entry.kind === "UPLOAD"}
									<Upload size={16} class="shrink-0" />
									<button
										type="button"
										class="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left after:absolute after:inset-0"
										title={`Open “${entry.title}” in browser`}
										onclick={() => host.openInBrowser(entry.url)}
									>
										<span class="text-xs text-base-content/65">Upload</span>
										<span class="truncate font-medium">{entry.title}</span>
										<ExternalLink size={13} class="ms-auto shrink-0" />
									</button>
								{:else}
									{@const Icon = icons[entry.kind]}
									{#if entry.kind === "CLEAR" || entry.kind === "RESTORE"}
										<Icon size={16} class="shrink-0" />
										<button
											type="button"
											class="@container/title min-w-0 flex-1 cursor-pointer truncate text-left font-medium after:absolute after:inset-0"
											title={entry.title}
											aria-label={entry.title}
											onclick={(e) => view(entry, "all", e.currentTarget)}
										>
											<span class="hidden @min-[9.5rem]/title:inline">{entry.title}</span>
											<span class="@min-[9.5rem]/title:hidden">{shortTitles[entry.kind]}</span>
										</button>
									{:else}
										<!-- Same sides as the marker lanes, regardless of the sync direction. -->
										<button
											type="button"
											class="flex flex-1 cursor-pointer items-center gap-2 after:absolute after:inset-0"
											title={entry.direction}
											aria-label={entry.direction}
											onclick={(e) => view(entry, "all", e.currentTarget)}
										>
											<HostLogo hostName={entry.set.hostName} class="size-5 shrink-0" />
											<Icon size={18} class="shrink-0" />
											<PostPinLogo class="size-5 shrink-0" />
										</button>
									{/if}
									{#if entry.counts.length}
										<div class="counts flex shrink-0 gap-1" data-counts={entry.counts.length}>
											{@render chips(entry, true)}
										</div>
									{/if}
									<ChevronRight size={14} class="shrink-0" />
								{/if}
							</li>
						{/each}
					</ul>
				{:else}
					<p class="py-8 text-center text-base-content/60">
						{history?.uploads === null
							? "No marker backups for this timeline yet."
							: "No uploads or marker actions for this timeline yet."}
					</p>
				{/each}
			{:catch error}
				<div role="alert" class="mt-4 alert alert-error">{errorMessage(error)}</div>
			{/await}
		</div>
		{#if selected}
			{@const entry = selected}
			{@const details = historyDetails(entry.set)}
			<div class="shrink-0 py-2.5">
				<p
					class="mb-2 line-clamp-2 text-xs wrap-anywhere"
					title={entry.set.exportName ?? timelineName ?? undefined}
				>
					{[entry.set.exportName ?? timelineName, details.target && `Changes in ${details.target}`]
						.filter(Boolean)
						.join(" · ")}
				</p>
				{#if entry.counts.length}
					<div role="group" aria-label="Filter changes" class="flex flex-wrap gap-1">
						<button
							type="button"
							class="cursor-pointer rounded-md bg-base-content/5 px-2 py-1 text-xs hover:ring-1 ring-inset aria-pressed:ring-1"
							aria-pressed={filter === "all"}
							onclick={() => filterBy("all")}
							>All {entry.counts.reduce((sum, c) => sum + c.count, 0)}</button
						>
						{@render chips(entry, false)}
					</div>
				{/if}
			</div>
			{#await changes}
				{@render loading()}
			{:then data}
				{#if data}
					<div bind:this={scroller} class="min-h-14 flex-1 overflow-y-auto">
						<HistoryChanges {data} {filter} {palette} />
					</div>
					{@render restore(entry)}
				{/if}
			{:catch error}
				<div role="alert" class="alert alert-error">{errorMessage(error)}</div>
				<button
					type="button"
					class="btn btn-sm mt-2 self-start"
					onclick={() => (changes = loadDetails(entry.set))}>Try again</button
				>
			{/await}
		{/if}
	</div>
	<form method="dialog" class="modal-backdrop"><button>close</button></form>
</dialog>

{#snippet loading()}
	<div role="status" class="flex justify-center py-8">
		<span class="loading loading-spinner"></span><span class="sr-only">Loading history</span>
	</div>
{/snippet}

<style>
	.counts .change {
		position: relative;
	}
	/* Keep the counters together. The detail view always uses full labels. */
	@container history (width < 25rem) {
		.counts[data-counts="3"] {
			--full: none;
			--compact: flex;
		}
	}
	@container history (width < 20rem) {
		.counts[data-counts="2"] {
			--full: none;
			--compact: flex;
		}
		.counts .change {
			padding-inline: 0.25rem;
		}
	}
	.counts .full {
		display: var(--full, inline);
	}
	.counts .compact {
		display: var(--compact, none);
	}

	.change {
		background: color-mix(in oklab, var(--tone) 10%, transparent);
		color: color-mix(in oklab, var(--tone) 52%, var(--color-base-content));
	}
	[data-kind="added"] {
		--tone: var(--color-success);
	}
	[data-kind="updated"] {
		--tone: var(--color-info);
	}
	[data-kind="removed"] {
		--tone: var(--color-error);
	}
</style>
