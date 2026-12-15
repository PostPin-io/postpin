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
	import UserInitials from "#lib/components/user/UserInitials.svelte";
	import { markerAuthorName, markerDateFormat, markerDateTimeFormat } from "./marker-list.ts";
	import { getResponses } from "./markers.remote";
	import { responsesKey } from "./marker-scope.ts";
	import { isInternalNote, responseAuthorName } from "./reply-audience.ts";
	import DeleteResponseButton from "./DeleteResponseButton.svelte";
	import Timecode from "#lib/components/timecode/Timecode.svelte";
	import CategoryBadge from "#lib/components/categories/CategoryBadge.svelte";
	import type { ReviewMarker } from "./types";
	import Pencil from "@lucide/svelte/icons/pencil";
	import Eye from "@lucide/svelte/icons/eye";
	import MessageSquare from "@lucide/svelte/icons/message-square";
	import { lastFrameOf } from "@postpin-io/shared/logic/ranges";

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
		/** The playhead is in this range, or this is the last marker it passed: shown in its red */
		playing?: boolean;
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
	const fallbackTitle = $derived(
		name
			? ""
			: (marker.description
					?.split("\n")
					.map((line) => line.trim())
					.find(Boolean) ?? ""),
	);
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
	// Closed markers stay recognizable when shown: a green tint, faded unless selected
	const resolvedClass = $derived(resolved ? "bg-success/10 opacity-70 hover:opacity-100" : "");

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
</script>

{#snippet categoryBadge(classes: string)}
	<CategoryBadge category={marker.category} class={classes} />
{/snippet}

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
		class="min-w-0 {expanded ? 'text-sm [overflow-wrap:anywhere]' : 'truncate text-xs'} {name
			? 'font-semibold'
			: fallbackTitle
				? 'text-base-content/70'
				: 'text-base-content/40 italic'} {resolved
			? 'text-base-content/70 line-through decoration-base-content/40'
			: ''}"
	>
		{name || fallbackTitle || "Untitled"}
	</span>
{/snippet}

<!-- Shared, whose it is, the responses and the category -->
{#snippet details()}
	{#if !expanded}{@render shareStatus()}{/if}
	{@render ownerBadge()}
	{#if !expanded}
		<span class="flex" title={authorName}>
			<Avatar name={authorName} hue={authorHue} variant={marker.author ? "member" : "guest"} />
		</span>
	{/if}
	{#if marker.responses.length > 0}
		<span
			class="flex items-center gap-1 text-xs text-base-content/60"
			title="{marker.responses.length} {marker.responses.length === 1 ? 'response' : 'responses'}"
		>
			<MessageSquare size={12} />{marker.responses.length}
		</span>
	{/if}
	<!-- Only a colored border: the card's edge has the color already, and a filled badge in every
	row would be louder than the titles -->
	<span class="flex max-w-28 min-w-0">
		<CategoryBadge category={marker.category} outline class="px-2 badge-sm text-base-content/80" />
	</span>
{/snippet}

<!-- Opens and closes the marker, whether it's selected or not. No button look: a quiet arrow at the
card's left edge like in a file tree, so the list doesn't get busier; the done circle stays next to
the title, like a to-do's. Its hit area is the row's height -->
{#snippet chevronButton()}
	<button
		type="button"
		class="-mr-1 flex h-8 w-5 shrink-0 cursor-pointer items-center justify-center rounded-field text-base-content/40 transition-opacity hover:text-base-content focus-visible:opacity-100 {chevronHidden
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
		class="btn btn-square shrink-0 btn-ghost btn-sm {classes}"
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

<!-- Phones get a bigger target (md); in front of the title, far from the pencil -->
{#snippet resolveButton(size: "sm" | "md" = "sm")}
	{@const iconSize = size === "md" ? 22 : 18}
	{@const box = size === "md" ? "size-12" : "size-8"}
	{#if marker.canResolve}
		<!-- A to-do circle that fills in when done. No aria-pressed: daisyUI would draw it as an
		active button; the label says the state -->
		<button
			type="button"
			class="btn btn-circle shrink-0 btn-ghost {size === 'md' ? 'btn-md' : 'btn-sm'} {resolved
				? 'text-success'
				: 'text-base-content/40 hover:text-success'}"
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
	<!-- The circle closes it, the row jumps there, the pencil edits and responds -->
	<article
		class="mx-1 flex items-center rounded-box border border-l-4 bg-base-100 shadow-sm {resolvedClass} {active
			? 'border-primary ring-1 ring-primary'
			: playing
				? 'border-error/70 ring-1 ring-error/40'
				: 'border-base-300'}"
		style:border-left-color={marker.category.color}
		data-marker-id={marker.id}
	>
		<span class="shrink-0 pl-1">{@render resolveButton("md")}</span>
		<button
			type="button"
			class="flex min-w-0 flex-1 flex-col items-start gap-1 py-3 pr-3 pl-1 text-left"
			onclick={() => {
				onchoose?.();
				onselect?.(marker.frame);
			}}
		>
			{#if marker.name?.trim()}
				<span class="w-full truncate font-semibold">{marker.name}</span>
			{:else}
				{@render categoryBadge("badge-md px-3 font-semibold")}
			{/if}
		</button>

		<div class="flex shrink-0 items-center gap-2 pr-1 text-xs font-medium text-base-content/70">
			{@render ownerBadge()}
			{#if !share && marker.shared}
				<span class="text-info" title="Shared with guests">
					<Globe size={12} aria-label="Shared with guests" />
				</span>
			{/if}
			<UserInitials name={authorName} hue={authorHue} />
			{#if marker.responses.length}
				<span class="flex items-center gap-0.5">
					<MessageSquare size={11} />{marker.responses.length}
				</span>
			{/if}
		</div>

		<button
			type="button"
			class="btn btn-square btn-ghost btn-lg"
			aria-label={marker.canUpdate ? "Edit marker" : "Marker details"}
			title={marker.canUpdate ? "Edit marker" : "Marker details"}
			onclick={() => onedit?.()}
		>
			{#if marker.canUpdate}<Pencil size={20} />{:else}<Eye size={20} />{/if}
		</button>
	</article>
{:else}
	<!-- A click selects the marker, one more (or the arrow) opens it; the locate button (or ⌥-click)
	jumps there -->
	<!-- svelte-ignore a11y_no_noninteractive_element_to_interactive_role -->
	<article
		class="group mx-1 max-w-full cursor-pointer overflow-hidden rounded-box border border-l-4 bg-base-100 shadow-sm transition-[color,border-color,opacity] hover:border-primary/60 {cut
			? 'opacity-50'
			: resolvedClass} {active
			? 'border-primary ring-1 ring-primary'
			: playing
				? 'border-error/70 ring-1 ring-error/40'
				: 'border-base-300'}"
		style:border-left-color={marker.category.color}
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
		<!-- Left the arrow that opens it and what it's about (done, title), right the details
		(responses, category; the timecode is in the open card, where it's edited too) and the jump.
		items-start: a title over several lines keeps the rest at the top. Hidden, the arrow's place
		reads as the card's padding -->
		<div class="flex items-start gap-1 py-1 pr-1 pl-1">
			{@render chevronButton()}
			{@render resolveButton()}
			{#if expanded}
				<!-- Open, the whole title shows, every line ending at the same edge: the details move down
				next to the byline, only the jump stays (where it is when closed) -->
				<div class="min-w-0 flex-1 py-1.5 leading-5">{@render title()}</div>
				{@render locateButton()}
			{:else}
				<div class="flex min-h-8 min-w-0 flex-1 items-center">
					{@render title()}
				</div>
				<div class="flex min-h-8 shrink-0 items-center gap-2 pl-1">{@render details()}</div>
				{@render locateButton()}
			{/if}
		</div>

		{#if expanded}
			<!-- Working in the open marker (reading, replying, typing a timecode) doesn't jump again -->
			<!-- Hangs under the title, between the circle and the jump button (pl-15: the header's padding,
			arrow, circle and gap; pr-10: the button and the gap), so the open card has the same columns
			as a closed one: the category and Reply stand under the other cards' categories -->
			<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
			<div
				class="flex cursor-auto flex-col gap-3 pr-10 pb-2.5 pl-15 text-sm"
				onclick={(e) => e.stopPropagation()}
				onmousedown={(e) => e.stopPropagation()}
			>
				<!-- Who and when, right under the title like a byline, the details on its right. An edit
				only in the date's tooltip: nearly every marker has one, the word would say nothing -->
				<div
					class="-mt-2 flex min-h-6 items-center justify-between gap-3 text-xs text-base-content/60"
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
