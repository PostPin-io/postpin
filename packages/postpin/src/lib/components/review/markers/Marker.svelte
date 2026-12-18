<script lang="ts">
	import { commandKeyLabel, hasCommandKey, isApplePlatform } from "#lib/keyboard.ts";
	import type { FrameRate } from "@postpin-io/shared/types/TimelineSnapshot";
	import ChevronDown from "@lucide/svelte/icons/chevron-down";
	import ChevronRight from "@lucide/svelte/icons/chevron-right";
	import Circle from "@lucide/svelte/icons/circle";
	import Locate from "@lucide/svelte/icons/locate";
	import CircleCheckBig from "@lucide/svelte/icons/circle-check-big";
	import MessageSquareReply from "@lucide/svelte/icons/message-square-reply";
	import Globe from "@lucide/svelte/icons/globe";
	import Lock from "@lucide/svelte/icons/lock";
	import RangeEdgeIcon from "../timeline/RangeEdgeIcon.svelte";
	import Avatar from "#lib/components/user/Avatar.svelte";
	import {
		markerAuthorName,
		markerDateFormat,
		markerDateTimeFormat,
		markerTitle,
	} from "./marker-list.ts";
	import { getResponses } from "./markers.remote";
	import { responsesKey } from "./marker-scope.ts";
	import { isInternalNote, responseAuthorName } from "./reply-audience.ts";
	import DeleteResponseButton from "./DeleteResponseButton.svelte";
	import Timecode from "#lib/components/timecode/Timecode.svelte";
	import CategoryBadge from "#lib/components/categories/CategoryBadge.svelte";
	import type { ReviewMarker } from "./types";
	import MessageSquare from "@lucide/svelte/icons/message-square";
	import { lastFrameOf } from "@postpin-io/shared/logic/ranges";
	import { timecodeFormat } from "#lib/components/timecode/timecode-format.svelte.ts";
	import type { FittedColumns, MarkerColumnId, MarkerRowSize } from "./marker-columns.ts";

	interface Props {
		active?: boolean;
		/** Cut with ⌘X, waiting to be pasted elsewhere */
		cut?: boolean;
		/** Description, responses and details are shown */
		expanded?: boolean;
		/** The arrow in front of the title opens or closes it, and a click while it's selectedAlone */
		onexpand?: (expanded: boolean) => void;
		/** The one selected marker: a click on it opens or closes it, instead of selecting it */
		selectedAlone?: boolean;
		/** The playhead is in this range, or this is the last marker it passed: its timecode is red */
		playing?: boolean;
		/** The playhead's flag at the row's edge: no playhead line, or no Timecode column to turn red
		 * and the row isn't the one at the line (that one has the line's half flag) */
		flag?: boolean;
		/** Every other row is a shade lighter */
		odd?: boolean;
		/** The list's columns, left to right ("title" is the title); its grid is --marker-columns */
		columns?: FittedColumns["shown"];
		/** How tall the row is; large adds a line of the description under the title, xlarge two */
		size?: MarkerRowSize;
		/** Jumps to the frame */
		onselect?: (frame: number) => void;
		/** Selects only this marker */
		onchoose?: () => void;
		ontoggle?: () => void;
		onrange?: () => void;
		/** Called with the new absolute frame when the marker's timecode is edited */
		onreposition?: (frame: number) => void;
		/** Called with the new duration when the range's out timecode is edited */
		onresize?: (duration: number) => void;
		/** Opens the response window below the list */
		onrespond?: () => void;
		/** Closes the marker as done, or opens it again */
		onresolve?: () => void;
		/** Shows it to the guests of the share links, or stops it */
		onshare?: () => void;
		marker: ReviewMarker;
		frameRate: FrameRate;
		startFrame: number;
		/** Timeline length in frames */
		frameCount: number;
		/** Phones: a flat row with an edit button instead of the expandable card */
		mobile?: boolean;
		/** Phones: opens the marker modal */
		onedit?: () => void;
		/** No editor shows its pointers (read-only review): the open marker lists them itself */
		showPointers?: boolean;
	}

	let {
		marker,
		active = false,
		cut = false,
		expanded = false,
		selectedAlone = false,
		playing = false,
		flag = false,
		odd = false,
		columns = ["title"],
		size = "medium",
		onselect,
		frameRate,
		startFrame,
		frameCount,
		onchoose,
		onexpand,
		ontoggle,
		onrange,
		onreposition,
		onresize,
		onrespond,
		onresolve,
		onshare,
		mobile = false,
		onedit,
		showPointers = false,
	}: Props = $props();

	import { useShare } from "../share-context.ts";
	import PointerSelector from "./pointers/PointerSelector.svelte";
	const getShare = useShare();
	const share = $derived(getShare());

	let responsesCollapsed = $state(false);

	// Only fetched while expanded and when there are any; guests get what's shown to them.
	// Not awaited: expanding a marker must not suspend the whole list
	const responsesQuery = $derived(
		expanded && marker.responses.length > 0
			? getResponses(responsesKey(marker.id, share?.token))
			: null,
	);
	const responses = $derived(responsesQuery?.current ?? []);

	// A range shows one end at a time; the icon in front switches between in and out
	let showOut = $state(false);

	// Shared with the search, so a date typed as shown here is found
	const dateTimeFormat = markerDateTimeFormat;
	const dateFormat = markerDateFormat;

	// Without a name the card still says something: the first line of the description, quieter
	// than a name, or "Untitled"
	const name = $derived(marker.name?.trim() ?? "");
	const fallbackTitle = $derived(name ? "" : markerTitle(marker));
	// Changed after it was made (its fields, closed state or pointers; not a reply), with a
	// minute's grace for the edits right after creating it
	const updated = $derived(
		new Date(marker.updatedAt).getTime() - new Date(marker.createdAt).getTime() > 60_000,
	);

	// The author in their color (user-color.ts): on phones as initials ("Laurenz Jänsch" → "LJ"),
	// on the closed card as a dot with their first letter, in the open one before their name
	const authorName = $derived(markerAuthorName(marker));
	const authorHue = $derived(marker.author?.hue ?? null);

	const resolved = $derived(!!marker.resolvedAt);
	const resolverName = $derived(
		marker.resolvedBy?.name ?? marker.resolvedByGuest?.name ?? "Deleted User",
	);
	const resolveTitle = $derived(
		resolved
			? `Closed by ${resolverName}${marker.canResolve ? " · click to reopen" : ""}`
			: "Close marker (done)",
	);

	// A click selects the marker without moving the playhead, so one can look through markers
	// while watching; a click on the selected one opens or closes it, like its arrow does for any
	// marker. A double-click switches it once: the first click selects it, the second opens it,
	// or the first one switched it already and the second does nothing (it would switch it back).
	// ⌥ jumps there instead, ⇧ and ⌘ select several
	let switchedOnFirstClick = false;

	function handleClick(e: MouseEvent) {
		if (e.shiftKey) {
			e.preventDefault();
			onrange?.();
		} else if (hasCommandKey(e)) {
			e.preventDefault();
			ontoggle?.();
		} else if (e.altKey) {
			onchoose?.();
			onselect?.(marker.frame);
		} else if (e.detail > 1) {
			if (e.detail === 2 && !switchedOnFirstClick) onexpand?.(!expanded);
		} else if (selectedAlone) {
			switchedOnFirstClick = true;
			onexpand?.(!expanded);
		} else {
			switchedOnFirstClick = false;
			onchoose?.();
		}
	}

	// Shift/cmd-clicks select markers, and a quick second click opens one: none of them selects
	// text (a double-click would mark the word under it, a triple-click the row)
	function handleMousedown(e: MouseEvent) {
		if (e.shiftKey || hasCommandKey(e) || e.detail > 1) e.preventDefault();
	}

	function handleKeydown(e: KeyboardEvent) {
		// Space stays with the player (play/pause), so one can keep watching while picking markers
		if (e.target === e.currentTarget && e.key === "Enter") {
			e.preventDefault();
			if (selectedAlone) onexpand?.(!expanded);
			else onchoose?.();
		}
	}

	// The arrow shows on hover only, so the list stays calm: and always on the selected marker (where
	// the guides point at it) and on open ones, which it closes. Hidden it keeps its place, so the
	// titles don't move
	const chevronHidden = $derived(!active && !expanded);

	// The header's line already sets off the open part; the footer gets its own only below content
	const hasBody = $derived(
		!!marker.resolvedAt || !!marker.description?.trim() || marker.responses.length > 0,
	);

	const altKeyLabel = isApplePlatform() ? "⌥" : "Alt";

	// The row's measures per size. The lead column keeps its width (the headings line up with it),
	// a small row only gets a smaller circle in it
	const SIZES = {
		small: {
			row: "min-h-7",
			title: "text-xs",
			hit: "h-7",
			circle: "btn-xs w-8",
			placeholder: "h-6 w-8",
			icon: 15,
			locate: "btn-xs",
			stroke: "top-1 bottom-1",
			flag: "top-2.5",
		},
		medium: {
			row: "min-h-9",
			title: "text-xs",
			hit: "h-8",
			circle: "btn-sm",
			placeholder: "size-8",
			icon: 18,
			locate: "btn-sm",
			stroke: "top-1.5 bottom-1.5",
			flag: "top-3.5",
		},
		large: {
			row: "min-h-12",
			title: "text-sm",
			hit: "h-10",
			circle: "btn-sm",
			placeholder: "size-8",
			icon: 20,
			locate: "btn-sm",
			stroke: "top-2 bottom-2",
			flag: "top-5",
		},
		xlarge: {
			row: "min-h-16",
			title: "text-sm",
			hit: "h-10",
			circle: "btn-sm",
			placeholder: "size-8",
			icon: 20,
			locate: "btn-sm",
			stroke: "top-2 bottom-2",
			flag: "top-7",
		},
	} as const;
	const sz = $derived(SIZES[size]);
	// Large rows: the description under a closed marker's title, one line (extra large: two). Without
	// a title it is the title already
	const descriptionLines = $derived(size === "xlarge" ? 2 : size === "large" ? 1 : 0);
	const descriptionPreview = $derived(
		descriptionLines > 0 && !expanded && name
			? (marker.description
					?.split("\n")
					.map((line) => line.trim())
					.filter(Boolean)
					.join(" ") ?? "")
			: "",
	);

	// The columns shown in the row; what isn't, the open marker's byline says instead
	const shownIds = $derived(
		new Set(columns.flatMap((c) => (c === "title" ? [] : [c.id]))) as Set<MarkerColumnId>,
	);
	// A closed marker steps back, its circle stays clear; hovering or selecting brings it forward. A
	// cut row is faded as a whole already
	const fade = $derived(
		resolved && !active && !cut ? "opacity-55 transition-opacity group-hover:opacity-90" : "",
	);
	// The category as a stroke at the row's left edge, dashed while cut
	const strokeBackground = $derived(
		cut
			? `repeating-linear-gradient(to bottom, ${marker.category.color} 0 3px, transparent 3px 6px)`
			: marker.category.color,
	);
</script>

<!-- Team: shown to the guests of the share links. Closed, a shared marker only says so; sharing
is next to Reply in the open one, both are about who reads along -->
{#snippet shareStatus()}
	{#if !share && marker.shared}
		<span class="flex shrink-0 text-info" title="Shared with guests">
			<Globe size={13} aria-label="Shared with guests" />
		</span>
	{/if}
{/snippet}

{#snippet shareButton()}
	{#if !share && marker.canShare}
		<button
			type="button"
			class="btn shrink-0 gap-1 btn-ghost px-2 btn-xs {marker.shared
				? 'text-info'
				: 'text-base-content/60'}"
			title={marker.shared ? "Shared with guests · click to stop sharing" : "Share with guests"}
			aria-label={marker.shared ? "Stop sharing with guests" : "Share with guests"}
			onclick={() => onshare?.()}
		>
			<Globe size={13} />
			<span class="@max-3xs:hidden">{marker.shared ? "Shared" : "Share"}</span>
		</button>
	{:else if !share && marker.shared}
		<span class="flex shrink-0 items-center gap-1 px-2 text-info" title="Shared with guests">
			<Globe size={13} aria-hidden="true" />
			<span class="@max-3xs:hidden">Shared</span>
		</span>
	{/if}
{/snippet}

<!-- Guests: what isn't theirs comes from the team, or from another guest by name -->
{#snippet ownerBadge()}
	{#if share && !marker.isOwn}
		<span
			class="badge max-w-24 shrink-0 truncate badge-soft badge-xs badge-info"
			title={marker.guest ? `From ${marker.guest.name ?? "a guest"}` : "From the team"}
		>
			{marker.guest ? (marker.guest.name ?? "Guest") : "Team"}
		</span>
	{/if}
{/snippet}

{#snippet title()}
	<!-- Open, the title is the card's heading: a size up, and it wraps (anywhere: a long word without
	spaces too, instead of pushing the rest out) -->
	<span
		class="min-w-0 {expanded ? 'text-sm [overflow-wrap:anywhere]' : `truncate ${sz.title}`} {name
			? `font-semibold ${active || expanded || resolved ? '' : 'text-base-content/80'}`
			: fallbackTitle
				? 'text-base-content/70'
				: 'text-base-content/40 italic'} {resolved
			? 'text-base-content/70 line-through decoration-base-content/40'
			: ''}"
	>
		{name || fallbackTitle || "Untitled"}
	</span>
{/snippet}

{#snippet responseCount()}
	{#if marker.responses.length > 0}
		<span
			class="flex items-center gap-1 text-xs text-base-content/60"
			title="{marker.responses.length} {marker.responses.length === 1 ? 'response' : 'responses'}"
		>
			<MessageSquare size={12} />{marker.responses.length}
		</span>
	{/if}
{/snippet}

<!-- The open marker's byline, right: the responses and the category, when no column shows them -->
{#snippet details()}
	{#if !shownIds.has("responses")}{@render responseCount()}{/if}
	{#if !shownIds.has("category")}
		<!-- Only a colored border: the stroke has the color already -->
		<span class="flex max-w-28 min-w-0">
			<CategoryBadge
				category={marker.category}
				outline
				class="px-2 badge-sm text-base-content/80"
			/>
		</span>
	{/if}
{/snippet}

<!-- One column of the row -->
{#snippet cell(id: MarkerColumnId)}
	{#if id === "timecode"}
		<span
			class="font-mono text-[11px] tabular-nums {playing
				? 'text-error'
				: active
					? 'text-base-content/70'
					: 'text-base-content/50'}"
			title={playing ? "The playhead is here" : undefined}
		>
			{timecodeFormat.position(marker.frame, frameRate, startFrame)}
		</span>
	{:else if id === "duration"}
		<span class="font-mono text-[11px] text-base-content/50 tabular-nums">
			{marker.duration > 0 ? timecodeFormat.length(marker.duration, frameRate) : "–"}
		</span>
	{:else if id === "shared"}
		{@render shareStatus()}
	{:else if id === "author"}
		<span class="flex" title={authorName}>
			<Avatar name={authorName} hue={authorHue} variant={marker.author ? "member" : "guest"} />
		</span>
	{:else if id === "responses"}
		{@render responseCount()}
	{:else if id === "category"}
		<span class="min-w-0 truncate text-[11.5px] text-base-content/60" title={marker.category.name}>
			{marker.category.name}
		</span>
	{:else if id === "createdAt"}
		<span
			class="truncate text-[11.5px] text-base-content/55 tabular-nums"
			title="Created {dateTimeFormat.format(marker.createdAt)}"
		>
			{dateFormat.format(marker.createdAt)}
		</span>
	{:else if id === "updatedAt"}
		<span
			class="truncate text-[11.5px] text-base-content/55 tabular-nums"
			title="Updated {dateTimeFormat.format(marker.updatedAt)}"
		>
			{dateFormat.format(marker.updatedAt)}
		</span>
	{:else if id === "resolvedAt"}
		{#if marker.resolvedAt}
			<span
				class="truncate text-[11.5px] text-base-content/55 tabular-nums"
				title="Closed by {resolverName} · {dateTimeFormat.format(marker.resolvedAt)}"
			>
				{dateFormat.format(marker.resolvedAt)}
			</span>
		{:else}
			<span class="text-[11.5px] text-base-content/30" title="Open">–</span>
		{/if}
	{/if}
{/snippet}

<!-- Opens and closes the marker, whether it's selected or not. No button look: a quiet arrow at the
card's left edge like in a file tree, so the list doesn't get busier; the done circle stays next to
the title, like a to-do's. Its hit area is the row's height -->
{#snippet chevronButton()}
	<button
		type="button"
		class="-mr-1 flex {mobile
			? 'h-8'
			: sz.hit} w-5 shrink-0 cursor-pointer items-center justify-center rounded-field text-base-content/40 transition-opacity hover:text-base-content focus-visible:opacity-100 {chevronHidden
			? 'opacity-0 group-hover:opacity-100'
			: ''}"
		title={expanded ? "Close" : "Open"}
		aria-label={expanded ? "Close marker" : "Open marker"}
		aria-expanded={expanded}
		data-guide={active && !expanded
			? `first-review/open${marker.isOwn && playing && marker.canUpdate ? " marker-ranges/expand" : ""}`
			: undefined}
		onclick={(e) => {
			e.stopPropagation();
			onexpand?.(!expanded);
		}}
		onmousedown={(e) => e.preventDefault()}
	>
		{#if expanded}<ChevronDown size={16} />{:else}<ChevronRight size={16} />{/if}
	</button>
{/snippet}

{#snippet locateButton(classes = "")}
	<!-- Jumping is its own button: a click only selects, to look through markers without the
		playhead following -->
	<button
		type="button"
		class="btn btn-square shrink-0 btn-ghost {sz.locate} {classes}"
		title="Jump to the marker ({altKeyLabel} + click on it)"
		aria-label="Jump to the marker"
		data-guide={active ? "first-review/jump" : undefined}
		onclick={(e) => {
			e.stopPropagation();
			onchoose?.();
			onselect?.(marker.frame);
		}}
	>
		<Locate size={16} />
	</button>
{/snippet}

<!-- Phones get a bigger target (md); in front of the title, far from the chevron that opens it -->
{#snippet resolveButton(size: "sm" | "md" = "sm")}
	{@const iconSize = size === "md" ? 22 : sz.icon}
	{@const box = size === "md" ? "size-12" : sz.placeholder}
	{#if marker.canResolve}
		<!-- A to-do circle that fills in when done. No aria-pressed: daisyUI would draw it as an
		active button; the label says the state -->
		<button
			type="button"
			class="btn btn-circle shrink-0 btn-ghost {size === 'md' ? 'btn-md' : sz.circle} {resolved
				? 'text-success'
				: size === 'md'
					? 'text-base-content/40 hover:text-success'
					: 'text-base-content/30 group-hover:text-base-content/50 hover:text-success!'}"
			title={resolveTitle}
			aria-label={resolved ? "Reopen marker" : "Close marker"}
			data-guide={active && !resolved ? "first-review/close" : undefined}
			onclick={(e) => {
				e.stopPropagation();
				onresolve?.();
			}}
		>
			{#if resolved}<CircleCheckBig size={iconSize} />{:else}<Circle size={iconSize} />{/if}
		</button>
	{:else if resolved}
		<span class="flex {box} shrink-0 items-center justify-center text-success" title={resolveTitle}>
			<CircleCheckBig size={iconSize} />
		</span>
	{:else}
		<!-- Keeps the titles of all cards in one column -->
		<span class="{box} shrink-0" aria-hidden="true"></span>
	{/if}
{/snippet}

{#if mobile}
	<!-- A row of the phone's list, like the desktop's without columns: the title and under it the
	category and who wrote it (not when it's the user). The circle closes it, the row jumps there,
	the chevron opens it (details, responses, editing) -->
	<article
		class="relative flex min-h-14 items-center {active ? 'bg-base-content/[11%]' : ''}"
		data-marker-id={marker.id}
	>
		<span
			class="pointer-events-none absolute inset-y-2 left-1 w-[3px] rounded-full"
			style:background={marker.category.color}
			aria-hidden="true"
		></span>
		<!-- Between the rows, from the title on; the list hides it above the first -->
		<span
			class="pointer-events-none absolute top-0 right-0 left-13 h-px bg-base-content/8"
			data-divider
			aria-hidden="true"
		></span>
		{#if flag}
			<span
				class="pointer-events-none absolute top-1/2 left-0 -translate-y-1/2 border-y-[5px] border-l-[7px] border-y-transparent border-l-error"
				aria-hidden="true"
			></span>
		{/if}
		<span class="shrink-0 pl-1">{@render resolveButton("md")}</span>
		<button
			type="button"
			class="flex min-w-0 flex-1 flex-col items-start gap-0.5 py-2 text-left {resolved
				? 'opacity-55'
				: ''}"
			onclick={() => {
				onchoose?.();
				onselect?.(marker.frame);
			}}
		>
			<span
				class="w-full truncate text-[15px] {name
					? `font-semibold ${active ? '' : 'text-base-content/90'}`
					: fallbackTitle
						? 'text-base-content/70'
						: 'text-base-content/40 italic'} {resolved
					? 'line-through decoration-base-content/40'
					: ''}"
			>
				{name || fallbackTitle || "Untitled"}
			</span>
			<span class="flex max-w-full min-w-0 items-center gap-1.5 text-xs text-base-content/55">
				<span
					class="size-1.5 shrink-0 rounded-full"
					style:background={marker.category.color}
					aria-hidden="true"
				></span>
				<span class="min-w-0 truncate">{marker.category.name}</span>
				{#if !marker.isOwn}
					<span class="opacity-50" aria-hidden="true">·</span>
					<span class="min-w-0 truncate">{authorName}</span>
				{/if}
			</span>
		</button>
		<button
			type="button"
			class="btn btn-square btn-ghost text-base-content/40 btn-md {resolved ? 'opacity-55' : ''}"
			aria-label="Open marker"
			title="Open marker"
			onclick={() => onedit?.()}
		>
			<ChevronRight size={20} />
		</button>
	</article>
{:else}
	<!-- A row of the list: a click selects the marker, one more (or the arrow) opens it; the locate
	button (or ⌥-click) jumps there. Every other row a shade lighter, the selected one lighter still,
	no frame: the list reads like a table -->
	<!-- svelte-ignore a11y_no_noninteractive_element_to_interactive_role -->
	<article
		class="group relative max-w-full cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary {active
			? 'bg-base-content/[11%]'
			: odd
				? 'bg-base-content/[3.5%] hover:bg-base-content/[6.5%]'
				: 'hover:bg-base-content/[6.5%]'} {cut ? 'opacity-50' : ''}"
		data-marker-id={marker.id}
		role="button"
		tabindex="0"
		aria-pressed={active}
		aria-expanded={expanded}
		title={cut
			? `Cut – paste with ${commandKeyLabel()}V, Esc to cancel`
			: selectedAlone
				? expanded
					? "Click to close"
					: "Click to open"
				: undefined}
		onclick={handleClick}
		onmousedown={handleMousedown}
		onkeydown={handleKeydown}
	>
		<!-- The category: a stroke at the left edge, over the whole height of an open marker too -->
		<span
			class="pointer-events-none absolute {sz.stroke} left-1 w-[3px] rounded-full"
			style:background={strokeBackground}
			aria-hidden="true"
		></span>
		{#if flag}
			<!-- The playhead's flag: where the list has no playhead line, or no Timecode column to turn red -->
			<span
				class="pointer-events-none absolute {sz.flag} left-0 border-y-4 border-l-[6px] border-y-transparent border-l-error"
				aria-hidden="true"
			></span>
		{/if}
		<!-- The columns of the header above (--marker-columns). items-start: an open title over several
		lines keeps the rest at the top -->
		<div
			class="grid items-start gap-x-2 pr-1 pl-3"
			style:grid-template-columns="var(--marker-columns)"
		>
			<span class="flex {sz.row} items-center">
				{@render chevronButton()}
				{@render resolveButton()}
			</span>
			{#each columns as column (column === "title" ? "title" : column.id)}
				{#if column === "title"}
					<div
						class="flex {sz.row} min-w-0 items-center gap-1.5 {expanded
							? 'py-2 leading-5'
							: ''} {fade}"
					>
						{#if descriptionPreview}
							<div class="flex min-w-0 flex-col {descriptionLines > 1 ? 'gap-0.5 py-1.5' : ''}">
								{@render title()}
								<span
									class="text-xs text-base-content/55 {descriptionLines > 1
										? 'line-clamp-2 [overflow-wrap:anywhere]'
										: 'truncate'}"
								>
									{descriptionPreview}
								</span>
							</div>
						{:else}
							{@render title()}
						{/if}
						{@render ownerBadge()}
					</div>
				{:else}
					<div
						class="flex {sz.row} min-w-0 items-center {column.width <= 32
							? 'justify-center'
							: ''} {fade}"
					>
						{@render cell(column.id)}
					</div>
				{/if}
			{/each}
			<span class="flex {sz.row} items-center justify-center">
				{@render locateButton(
					active
						? ""
						: "opacity-30 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity",
				)}
			</span>
		</div>

		{#if expanded}
			<!-- Working in the open marker (reading, replying, typing a timecode) doesn't jump again -->
			<!-- Starts under the title column (--marker-title-x), ends before the jump button (pr-10), so
			it reads as the title's own -->
			<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
			<div
				class="flex cursor-auto flex-col gap-3 pr-10 pb-2.5 text-sm {fade}"
				style:padding-left="var(--marker-title-x)"
				onclick={(e) => e.stopPropagation()}
				onmousedown={(e) => e.stopPropagation()}
			>
				<!-- Who and when, right under the title like a byline; on its right what no column shows.
				An edit only in the date's tooltip: nearly every marker has one, the word would say nothing -->
				<div
					class="-mt-1 flex min-h-6 items-center justify-between gap-3 text-xs text-base-content/60"
				>
					<p class="flex min-w-0 items-center gap-1.5">
						<Avatar
							image={marker.author?.image}
							name={authorName}
							hue={authorHue}
							variant={marker.author ? "member" : "guest"}
						/>
						<span class="min-w-0 truncate">{authorName}</span>
						<span aria-hidden="true">·</span>
						<span
							class="shrink-0 tabular-nums"
							title="Created {dateTimeFormat.format(marker.createdAt)}{updated
								? ` · updated ${dateTimeFormat.format(marker.updatedAt)}`
								: ''}"
						>
							{dateFormat.format(marker.createdAt)}
						</span>
					</p>
					<div class="flex shrink-0 items-center gap-2">{@render details()}</div>
				</div>
				{#if marker.resolvedAt}
					<!-- No icon: the circle right above says it already -->
					<p class="flex items-center text-xs text-success">
						<span class="min-w-0 truncate">
							Closed by {resolverName} · {dateTimeFormat.format(marker.resolvedAt)}
						</span>
					</p>
				{/if}
				{#if marker.description?.trim()}
					<!-- Long notes stay readable: a size up, looser lines, and a gap between paragraphs
					(every line break starts one, a blank line adds a bit more) -->
					<div class="flex flex-col gap-1.5 text-[13px] leading-relaxed text-base-content/80">
						{#each marker.description.trim().split("\n") as line, index (index)}
							{#if line.trim()}
								<p class="break-words whitespace-pre-wrap">{line}</p>
							{:else}
								<span class="h-1" aria-hidden="true"></span>
							{/if}
						{/each}
					</div>
				{/if}

				{#if responses.length > 0}
					<button
						type="button"
						class="flex items-center gap-1 self-start text-xs font-semibold text-base-content/70 hover:text-base-content"
						aria-expanded={!responsesCollapsed}
						onclick={() => (responsesCollapsed = !responsesCollapsed)}
					>
						{#if responsesCollapsed}<ChevronRight size={14} />{:else}<ChevronDown size={14} />{/if}
						Responses ({responses.length})
					</button>
				{/if}
				{#if responses.length > 0 && !responsesCollapsed}
					<ol class="w-full" aria-label="Responses">
						{#each responses as response, index (response.id)}
							{@const isLast = index === responses.length - 1}
							{@const note = isInternalNote(marker, response, !!share)}
							<li class="relative flex w-full gap-3 {isLast ? '' : 'pb-3'}">
								<!-- Connector line to the next response -->
								{#if !isLast}
									<span
										class="absolute top-7 -bottom-2 left-2.5 w-px -translate-x-1/2 bg-base-300"
										aria-hidden="true"
									></span>
								{/if}

								<!-- No background of its own: it would show as a box on a closed marker's tinted card. The
								line starts below the icon anyway -->
								<span class="relative z-10 mt-2 flex shrink-0 self-start">
									<Avatar
										image={response.author?.image}
										name={response.author?.name}
										hue={response.author?.hue}
										variant={response.author ? "member" : "guest"}
										size="lg"
									/>
								</span>

								<!-- An internal note where guests read along: yellow, with a lock -->
								<div
									class="min-w-0 flex-1 rounded-box border px-3 py-2 {note
										? 'border-warning/40 bg-warning/10'
										: 'border-base-300 bg-base-200/40'}"
								>
									<p class="text-xs break-words whitespace-pre-wrap">{response.content}</p>
									<div class="mt-1 flex items-center gap-1 text-[11px] text-base-content/60">
										{#if note}<Lock size={10} aria-hidden="true" />{/if}
										<span class="min-w-0 flex-1 truncate">
											{responseAuthorName(response)} · {dateTimeFormat.format(
												response.createdAt,
											)}{note ? " · Internal" : ""}
										</span>
										{#if response.canDelete}
											<DeleteResponseButton
												responseId={response.id}
												visibleToGuests={response.visibleToGuests}
												size={11}
											/>
										{/if}
									</div>
								</div>
							</li>
						{/each}
					</ol>
				{/if}

				<!-- Only the actions: where it is on the left, replying on the right. The line sets them off
				from what was written above -->
				<div
					class="@container flex items-center justify-between gap-3 text-xs text-base-content/60 {hasBody
						? 'border-t border-base-300 pt-2'
						: ''}"
				>
					<div class="flex min-w-0 items-center gap-1 font-mono text-[11px]">
						{#if marker.duration > 0}
							<button
								type="button"
								class="cursor-pointer opacity-80 hover:opacity-100"
								title={showOut
									? "Range end – click to show the start"
									: "Range start – click to show the end"}
								aria-label={showOut ? "Show range start" : "Show range end"}
								data-guide={active && marker.canUpdate ? "marker-ranges/range-end" : undefined}
								onclick={() => (showOut = !showOut)}
							>
								<!-- The same half diamonds as on the timeline -->
								<RangeEdgeIcon
									edge={showOut ? "end" : "start"}
									size={12}
									fill={marker.category.color}
									strokeWidth={0}
								/>
							</button>
						{/if}
						{#if showOut && marker.duration > 0}
							<Timecode
								bind:frame={
									() => lastFrameOf(marker),
									(end) => onresize?.(Math.max(end - marker.frame + 1, 1))
								}
								{frameRate}
								{startFrame}
								{frameCount}
								editable={marker.canUpdate}
							/>
						{:else}
							<Timecode
								bind:frame={() => marker.frame, (f) => onreposition?.(f)}
								guide={active && marker.canUpdate ? "marker-ranges/timecode" : undefined}
								{frameRate}
								{startFrame}
								{frameCount}
								editable={marker.canUpdate}
							/>
						{/if}
					</div>
					<div class="flex shrink-0 items-center gap-1">
						{#if showPointers && marker.pointers.length > 0}
							<PointerSelector
								{marker}
								scope={{ exportId: marker.exportId, shareToken: share?.token }}
							/>
						{/if}
						{@render shareButton()}
						<!-- Tinted so it reads as a button; the response window opens below the list.
						Not for a Viewer: they read the conversation, they don't take part -->
						{#if marker.canRespond}
							<button
								type="button"
								class="btn shrink-0 gap-1 btn-soft px-2 btn-primary btn-xs"
								title="Reply to this marker"
								aria-label="Reply"
								data-guide={active ? "first-review/open-responses" : undefined}
								onclick={() => onrespond?.()}
							>
								<MessageSquareReply size={13} />
								<span class="@max-3xs:hidden">Reply</span>
							</button>
						{/if}
					</div>
				</div>
			</div>
		{/if}
	</article>
{/if}
