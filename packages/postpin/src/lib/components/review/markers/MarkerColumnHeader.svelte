<script lang="ts">
	import ChevronDown from "@lucide/svelte/icons/chevron-down";
	import ChevronUp from "@lucide/svelte/icons/chevron-up";
	import Columns3 from "@lucide/svelte/icons/columns-3";
	import RectangleHorizontal from "@lucide/svelte/icons/rectangle-horizontal";
	import Rows2 from "@lucide/svelte/icons/rows-2";
	import Rows3 from "@lucide/svelte/icons/rows-3";
	import Rows4 from "@lucide/svelte/icons/rows-4";
	import Globe from "@lucide/svelte/icons/globe";
	import MessageSquare from "@lucide/svelte/icons/message-square";
	import User from "@lucide/svelte/icons/user";
	import type { Component } from "svelte";
	import {
		MARKER_COLUMNS,
		MARKER_ROW_SIZES,
		type FittedColumns,
		type MarkerColumnId,
		type MarkerRowSize,
	} from "./marker-columns.ts";
	import { markerColumns } from "./marker-columns.svelte.ts";
	import { SORT_FIELDS, type SortDirection, type SortField } from "./marker-list.ts";

	// The marker list's column headings: a click on one sorts by it (again: the other way round), the
	// button at the end or a right-click on the headings picks the columns

	interface Props {
		fitted: FittedColumns;
		sortField: SortField;
		sortDirection: SortDirection;
		onsort: (field: SortField) => void;
		/** Share-link guests: they don't share markers, no Shared column */
		guest?: boolean;
	}
	let { fitted, sortField, sortDirection, onsort, guest = false }: Props = $props();

	// The narrow columns are headed by an icon, the label is in the tooltip
	const ICONS: Partial<Record<MarkerColumnId, Component<{ size?: number }>>> = {
		shared: Globe,
		author: User,
		responses: MessageSquare,
	};

	const SIZE_ICONS: Record<MarkerRowSize, Component<{ size?: number }>> = {
		small: Rows4,
		medium: Rows3,
		large: Rows2,
		xlarge: RectangleHorizontal,
	};

	const sortLabel = $derived(SORT_FIELDS.find((f) => f.field === sortField)?.label ?? "");

	const menuColumns = $derived(MARKER_COLUMNS.filter((c) => !(guest && c.teamOnly)));
	const droppedIds = $derived(new Set(fitted.dropped.map((c) => c.id)));
	// Sorted by a column that isn't shown: the menu button says so, its heading can't
	const sortHidden = $derived(
		sortField !== "title" && !fitted.shown.some((c) => c !== "title" && c.sort === sortField),
	);
	const menuTitle = $derived(
		[
			"Columns and row size",
			fitted.dropped.length > 0 &&
				`${fitted.dropped.length} don't fit, widen the list to see ${fitted.dropped.length === 1 ? "it" : "them"}`,
			sortHidden && `sorted by ${sortLabel}`,
		]
			.filter(Boolean)
			.join(" · "),
	);

	// The menu is a popover in the top layer: the list it sits in scrolls and would cut it off. The
	// button opens it under itself, a right-click on the headings where the pointer is
	const menuId = $props.id();
	let menu = $state<HTMLElement>();
	let button = $state<HTMLElement>();
	let openAt: { x: number; y: number } | null = null;

	/** Inside the window, 8px from its edges */
	function place() {
		if (!menu || !button) return;
		const { offsetWidth: width, offsetHeight: height } = menu;
		const rect = button.getBoundingClientRect();
		const at = openAt ?? { x: rect.right - width, y: rect.bottom + 4 };
		menu.style.left = `${Math.max(8, Math.min(at.x, innerWidth - width - 8))}px`;
		menu.style.top = `${Math.max(8, Math.min(at.y, innerHeight - height - 8))}px`;
	}

	function openAtPointer(event: MouseEvent) {
		event.preventDefault();
		openAt = { x: event.clientX, y: event.clientY };
		if (menu?.matches(":popover-open")) place();
		else menu?.showPopover();
	}
</script>

<!-- Like the project and timeline tables: a chevron, only on the column it is sorted by -->
{#snippet chevron()}
	{#if sortDirection === "asc"}<ChevronUp size={12} />{:else}<ChevronDown size={12} />{/if}
{/snippet}

<!-- A right-click anywhere on the headings opens the column menu, like in the NLEs -->
<div
	class="sticky top-0 z-2 grid shrink-0 items-center gap-x-2 border-b border-base-content/10 bg-base-200 pr-1 pl-3 text-[11px] font-medium text-base-content/50 select-none"
	style:grid-template-columns="var(--marker-columns)"
	role="row"
	tabindex="-1"
	oncontextmenu={openAtPointer}
>
	<span aria-hidden="true"></span>
	{#each fitted.shown as column (column === "title" ? "title" : column.id)}
		{#if column === "title"}
			{@const sorted = sortField === "title"}
			<button
				type="button"
				class="flex h-6 min-w-0 cursor-pointer items-center gap-0.5 justify-self-start hover:text-base-content/80 {sorted
					? 'text-base-content/85'
					: ''}"
				role="columnheader"
				aria-sort={sorted ? (sortDirection === "asc" ? "ascending" : "descending") : "none"}
				title="Title · click to sort{sorted ? ' the other way round' : ''}"
				onclick={() => onsort("title")}
			>
				Title
				{#if sorted}{@render chevron()}{/if}
			</button>
		{:else}
			{@const Icon = ICONS[column.id]}
			{@const sorted = column.sort === sortField}
			{@const field = column.sort}
			{#if field}
				<button
					type="button"
					class="flex h-6 min-w-0 cursor-pointer items-center gap-0.5 hover:text-base-content/80 {Icon
						? 'justify-center'
						: ''} {sorted ? 'text-base-content/85' : ''}"
					role="columnheader"
					aria-sort={sorted ? (sortDirection === "asc" ? "ascending" : "descending") : "none"}
					title="{column.label} · click to sort{sorted ? ' the other way round' : ''}"
					onclick={() => onsort(field)}
				>
					{#if Icon}<Icon size={12} />{:else}<span class="truncate">{column.label}</span>{/if}
					{#if sorted}{@render chevron()}{/if}
				</button>
			{:else}
				<span
					class="flex h-6 min-w-0 items-center {Icon ? 'justify-center' : ''}"
					role="columnheader"
					title={column.label}
				>
					{#if Icon}<Icon size={12} />{:else}<span class="truncate">{column.label}</span>{/if}
				</span>
			{/if}
		{/if}
	{/each}

	<button
		bind:this={button}
		type="button"
		class="btn relative btn-square justify-self-center btn-ghost text-base-content/60 btn-xs"
		popovertarget={menuId}
		title={menuTitle}
		aria-label={menuTitle}
		onclick={() => (openAt = null)}
	>
		<Columns3 size={14} />
		{#if fitted.dropped.length > 0}
			<span
				class="absolute -top-1 -right-1.5 min-w-3.5 rounded-full bg-base-300 px-1 text-[9px] leading-3.5 font-semibold text-base-content tabular-nums"
				aria-hidden="true">{fitted.dropped.length}</span
			>
		{/if}
	</button>
	<!-- Stays open while columns are switched, so several can be in a row; a click outside closes it -->
	<div
		bind:this={menu}
		id={menuId}
		popover="auto"
		class="[inset:auto] m-0 max-h-[calc(100vh-1rem)] w-56 overflow-y-auto rounded-box bg-base-100 p-0 text-sm font-normal text-base-content shadow-lg"
		ontoggle={(event) => {
			if ((event as ToggleEvent).newState === "open") place();
			else openAt = null;
		}}
	>
		<!-- How tall the rows are, on top: it changes the whole list at a glance -->
		<div class="px-4 pt-3 pb-1">
			<p class="mb-1.5 text-xs font-semibold text-base-content/50">Row size</p>
			<!-- Icons, fewer bars the taller the rows; the names are in the tooltips -->
			<div class="join w-full" role="group" aria-label="Row size">
				{#each MARKER_ROW_SIZES as size (size.id)}
					{@const Icon = SIZE_ICONS[size.id]}
					<button
						type="button"
						class="btn join-item flex-1 btn-xs {markerColumns.sizeFor(guest) === size.id
							? 'btn-active'
							: ''}"
						title={size.label}
						aria-label={size.label}
						aria-pressed={markerColumns.sizeFor(guest) === size.id}
						onclick={() => markerColumns.setSize(size.id)}
					>
						<Icon size={14} />
					</button>
				{/each}
			</div>
		</div>
		<ul class="menu w-full p-2">
			<li class="menu-title px-2 py-1">Columns</li>
			<li class="menu-disabled">
				<span class="flex items-center gap-2">
					<input type="checkbox" class="checkbox checkbox-xs" checked disabled />
					Title
					<span class="ml-auto text-xs">always</span>
				</span>
			</li>
			{#each menuColumns as column (column.id)}
				<li>
					<label class="flex items-center gap-2">
						<input
							type="checkbox"
							class="checkbox checkbox-xs checkbox-primary"
							checked={markerColumns.has(column.id)}
							onchange={() => markerColumns.toggle(column.id)}
						/>
						{column.label}
						{#if droppedIds.has(column.id)}
							<span class="ml-auto text-xs text-base-content/50">doesn't fit</span>
						{/if}
					</label>
				</li>
			{/each}
			<li class="mt-1 menu-title px-2 py-1">Sort by</li>
			{#each SORT_FIELDS as { field, label } (field)}
				<li>
					<button
						type="button"
						class="justify-between {sortField === field ? 'menu-active' : ''}"
						title={sortField === field ? "Click to sort the other way round" : undefined}
						onclick={() => onsort(field)}
					>
						{label}
						{#if sortField === field}{@render chevron()}{/if}
					</button>
				</li>
			{/each}
			<li class="pointer-events-none my-1 border-t border-base-content/10" role="separator"></li>
			<li>
				<button type="button" onclick={() => markerColumns.reset()}>Reset columns</button>
			</li>
		</ul>
	</div>
</div>
