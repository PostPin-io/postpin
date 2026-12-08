<script lang="ts">
	import Check from "@lucide/svelte/icons/check";
	import Funnel from "@lucide/svelte/icons/funnel";
	import Globe from "@lucide/svelte/icons/globe";
	import FunnelX from "@lucide/svelte/icons/funnel-x";
	import X from "@lucide/svelte/icons/x";
	import CategoryBadge from "#lib/components/categories/CategoryBadge.svelte";
	import { contrastColor } from "#lib/components/categories/category-color.ts";
	import { matchesSearch } from "#lib/search.ts";

	type Category = { id: string; name: string; color: string };

	interface Props {
		/** All of the project's categories, to pick from */
		categories: Category[];
		/** The ones filtered for, in the order of `categories` */
		activeIds: string[];
		/** Team: only the markers shared with guests */
		sharedOnly: boolean;
		/** Anything narrows the list, the search included: shows "Clear all filters" */
		filtered: boolean;
		ontoggle: (categoryId: string) => void;
		onclearcategories: () => void;
		onremoveshared: () => void;
		/** Also empties the search, which has no chip: its text is right there in the field */
		onclear: () => void;
	}
	let {
		categories,
		activeIds,
		sharedOnly,
		filtered,
		ontoggle,
		onclearcategories,
		onremoveshared,
		onclear,
	}: Props = $props();

	let active = $derived(categories.filter((c) => activeIds.includes(c.id)));
	let categorySearch = $state("");
	let found = $derived(categories.filter((c) => matchesSearch(c.name, categorySearch)));
</script>

<!-- Picking the categories, and what narrows the list (and the player and timeline), each removable -->
<div class="mb-2 flex shrink-0 flex-wrap items-center gap-1 px-2" role="group" aria-label="Filters">
	{#if categories.length > 0}
		<!-- Stays open while the focus is inside: the list has tabindex so clicks keep it there -->
		<div class="dropdown dropdown-start">
			<div
				tabindex="0"
				role="button"
				class="btn gap-1 btn-ghost px-1.5 btn-xs {active.length === 0
					? 'font-normal text-base-content/70'
					: ''}"
				title="Filter by category"
				aria-label="Filter by category"
			>
				<Funnel size={14} aria-hidden="true" />
				{#if active.length === 0}Filter by category{/if}
			</div>
			<ul
				tabindex="-1"
				class="menu dropdown-content z-10 max-h-80 w-56 flex-nowrap overflow-y-auto rounded-box bg-base-100 p-2 shadow-sm"
			>
				<li class="p-0 menu-title">
					<input
						type="search"
						class="input w-full input-xs"
						placeholder="Search categories"
						aria-label="Search categories"
						bind:value={categorySearch}
					/>
				</li>
				<!-- A check on the right marks what's picked; the rows stay buttons, no checkboxes -->
				<li>
					<button
						type="button"
						class="justify-between"
						aria-pressed={activeIds.length === 0}
						onclick={onclearcategories}
					>
						All
						{#if activeIds.length === 0}<Check size={14} aria-hidden="true" />{/if}
					</button>
				</li>
				{#each found as category (category.id)}
					{@const picked = activeIds.includes(category.id)}
					<li>
						<button
							type="button"
							class="justify-between gap-2"
							aria-pressed={picked}
							onclick={() => ontoggle(category.id)}
						>
							<CategoryBadge {category} class="badge-xs" />
							{#if picked}<Check size={14} class="shrink-0" aria-hidden="true" />{/if}
						</button>
					</li>
				{:else}
					<li class="menu-disabled"><span>No matching category</span></li>
				{/each}
			</ul>
		</div>
	{/if}
	{#each active as category (category.id)}
		<button
			type="button"
			class="badge max-w-full min-w-0 gap-0.5 pr-1 badge-sm"
			style:background-color={category.color}
			style:border-color={category.color}
			style:color={contrastColor(category.color)}
			title="Remove filter: {category.name}"
			aria-label="Remove filter {category.name}"
			onclick={() => ontoggle(category.id)}
		>
			<span class="min-w-0 truncate">{category.name}</span>
			<X size={12} class="shrink-0" aria-hidden="true" />
		</button>
	{/each}
	{#if sharedOnly}
		<button
			type="button"
			class="badge gap-1 badge-outline pr-1 badge-sm badge-info"
			title="Remove filter: shared with guests"
			aria-label="Remove filter shared with guests"
			onclick={onremoveshared}
		>
			<Globe size={12} class="shrink-0" aria-hidden="true" />
			Shared with guests
			<X size={12} class="shrink-0" aria-hidden="true" />
		</button>
	{/if}
	{#if filtered}
		<button
			type="button"
			class="btn ml-auto btn-square btn-ghost btn-xs"
			title="Clear all filters"
			aria-label="Clear all filters"
			onclick={onclear}
		>
			<FunnelX size={16} />
		</button>
	{/if}
</div>
