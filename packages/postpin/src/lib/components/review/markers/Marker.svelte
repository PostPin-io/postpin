<script lang="ts">
	import { commandKeyLabel, hasCommandKey, isApplePlatform } from "#lib/keyboard.ts";
	import type { FrameRate } from "@postpin-io/shared/types/TimelineSnapshot";
	import ChevronDown from "@lucide/svelte/icons/chevron-down";
	import ChevronRight from "@lucide/svelte/icons/chevron-right";
	import Circle from "@lucide/svelte/icons/circle";
	import Locate from "@lucide/svelte/icons/locate";
	import CircleCheckBig from "@lucide/svelte/icons/circle-check-big";
	import MessageSquareReply from "@lucide/svelte/icons/message-square-reply";
	import UserRound from "@lucide/svelte/icons/user-round";
	import Globe from "@lucide/svelte/icons/globe";
	import Lock from "@lucide/svelte/icons/lock";
	import RangeEdgeIcon from "../timeline/RangeEdgeIcon.svelte";
	import {
		initials,
		markerAuthorName,
		markerDateFormat,
		markerDateTimeFormat,
	} from "./marker-list.ts";
	import { getResponses } from "./markers.remote";
	import { responsesKey } from "./marker-scope.ts";
	import { isInternalNote, responseAuthorName } from "./reply-audience.ts";
	import DeleteResponseButton from "./DeleteResponseButton.svelte";
	import Timecode from "#lib/components/timecode/Timecode.svelte";
	import RelativeTime from "#lib/components/layout/RelativeTime.svelte";
	import CategoryBadge from "#lib/components/categories/CategoryBadge.svelte";
	import type { ReviewMarker } from "./types";
	import Pencil from "@lucide/svelte/icons/pencil";
	import MessageSquare from "@lucide/svelte/icons/message-square";
	import { lastFrameOf } from "@postpin-io/shared/logic/ranges";

	interface Props {
		active?: boolean;
		/** Cut with ⌘X, waiting to be pasted elsewhere */
		cut?: boolean;
		/** Description, responses and details are shown */
		expanded?: boolean;
		/** Only while it's the one selected marker: a click on it opens or closes it */
		onexpand?: (expanded: boolean) => void;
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
	}

	let {
		marker,
		active = false,
		cut = false,
		expanded = false,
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
	}: Props = $props();

	import { useShare } from "../share-context.ts";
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
	// Narrow cards: just the year, the full date stays in the tooltip
	const yearFormat = new Intl.DateTimeFormat(undefined, { year: "numeric" });
	// Changed after it was made (its fields, closed state or pointers; not a reply), with a
	// minute's grace for the edits right after creating it
	const updated = $derived(
		new Date(marker.updatedAt).getTime() - new Date(marker.createdAt).getTime() > 60_000,
	);

	// Phones: the author as initials ("Laurenz Jänsch" → "LJ", "Laurenz" → "LA"), full name as tooltip
	const authorName = $derived(markerAuthorName(marker));
	const authorInitials = $derived(initials(authorName));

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
	// while watching; a click on the selected one opens it. Opening is on purpose, so going
	// through markers keeps the list short. ⌥ jumps there instead, ⇧ and ⌘ select several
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
		} else if (onexpand) {
			onexpand(!expanded);
		} else {
			onchoose?.();
		}
	}

	// Shift/cmd-clicks select markers, and a quick second click opens the selected one: none of
	// them selects text (a double-click would mark the word under it, a triple-click the row)
	function handleMousedown(e: MouseEvent) {
		if (e.shiftKey || hasCommandKey(e) || e.detail > 1) e.preventDefault();
	}

	function handleKeydown(e: KeyboardEvent) {
		// Space stays with the player (play/pause), so one can keep watching while picking markers
		if (e.target === e.currentTarget && e.key === "Enter") {
			e.preventDefault();
			if (onexpand) onexpand(!expanded);
			else onchoose?.();
		}
	}

	// The header's line already sets off the open part; the footer gets its own only below content
	const hasBody = $derived(
		!!marker.resolvedAt || !!marker.description?.trim() || marker.responses.length > 0,
	);

	const altKeyLabel = isApplePlatform() ? "⌥" : "Alt";
</script>

{#snippet categoryBadge(classes: string)}
	<CategoryBadge category={marker.category} class={classes} />
{/snippet}

<!-- Team: shown to the guests of the share links. A shared marker always says so; on the others the
globe comes up on hover, so the list stays quiet -->
{#snippet shareButton(size: number)}
	{#if !share && marker.canShare}
		<button
			type="button"
			class="btn btn-square shrink-0 btn-ghost btn-xs {marker.shared
				? 'text-info'
				: 'text-base-content/40 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:hidden'}"
			title={marker.shared ? "Shared with guests · click to stop sharing" : "Share with guests"}
			aria-label={marker.shared ? "Stop sharing with guests" : "Share with guests"}
			onclick={(e) => {
				e.stopPropagation();
				onshare?.();
			}}
		>
			<Globe {size} />
		</button>
	{:else if !share && marker.shared}
		<span class="flex shrink-0 text-info" title="Shared with guests">
			<Globe {size} aria-label="Shared with guests" />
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
			<span title={authorName}>{authorInitials}</span>
			{#if marker.responses.length}
				<span class="flex items-center gap-0.5">
					<MessageSquare size={11} />{marker.responses.length}
				</span>
			{/if}
		</div>

		<button
			type="button"
			class="btn btn-square btn-ghost btn-lg"
			aria-label="Edit marker"
			onclick={() => onedit?.()}
		>
			<Pencil size={20} />
		</button>
	</article>
{:else}
	<!-- A click selects the marker, one more opens it; the locate button (or ⌥-click) jumps there -->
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
			: onexpand
				? expanded
					? "Click to close"
					: "Click to open"
				: undefined}
		onclick={handleClick}
		onmousedown={handleMousedown}
		onkeydown={handleKeydown}
	>
		<!-- Left what it's about (done, title), right the details (responses, category; the timecode
		is in the open card, where it's edited too)
		and the jump. items-start: a title over several lines keeps the rest at the top -->
		<div class="flex items-start gap-1 py-1 pr-1 pl-1">
			{@render resolveButton()}
			<div
				class="flex min-h-8 min-w-0 flex-1 items-center"
				data-guide={onexpand && !expanded
					? `first-review/open${marker.isOwn && playing && marker.canUpdate ? " marker-ranges/expand" : ""}`
					: undefined}
			>
				{#if marker.name?.trim()}
					<!-- anywhere: a long word without spaces wraps too, instead of pushing the rest out -->
					<span
						class="min-w-0 text-xs font-semibold {expanded
							? '[overflow-wrap:anywhere]'
							: 'truncate'} {resolved
							? 'text-base-content/70 line-through decoration-base-content/40'
							: ''}"
					>
						{marker.name}
					</span>
				{/if}
			</div>
			<div class="flex min-h-8 shrink-0 items-center gap-2 pl-1">
				{@render shareButton(14)}
				{@render ownerBadge()}
				{#if marker.responses.length > 0}
					<span
						class="flex items-center gap-1 text-xs text-base-content/60"
						title="{marker.responses.length} {marker.responses.length === 1
							? 'response'
							: 'responses'}"
					>
						<MessageSquare size={12} />{marker.responses.length}
					</span>
				{/if}
				<span class="flex max-w-28 min-w-0">
					{@render categoryBadge("badge-sm px-2")}
				</span>
			</div>
			<!-- Jumping is its own button: a click only selects, to look through markers without the
			playhead following -->
			<button
				type="button"
				class="btn btn-square shrink-0 btn-ghost btn-sm"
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
		</div>

		{#if expanded}
			<!-- Working in the open marker (reading, replying, typing a timecode) doesn't jump again -->
			<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
			<div
				class="mx-2 flex cursor-auto flex-col gap-3 border-t border-base-300 px-1 pt-3 pb-3 text-sm"
				onclick={(e) => e.stopPropagation()}
				onmousedown={(e) => e.stopPropagation()}
			>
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
								<span class="relative z-10 mt-2 shrink-0 self-start text-base-content/60">
									<UserRound size={20} aria-hidden="true" />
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

				<div
					class="@container flex items-center justify-between gap-3 text-xs text-base-content/60 {hasBody
						? 'border-t border-base-300 pt-2'
						: ''}"
				>
					<!-- Getting narrower: the author becomes initials first, then "Updated" goes, then the date
					is just the year -->
					<div class="flex min-w-0 items-center gap-3">
						<span class="truncate @max-md:hidden">By {authorName}</span>
						<span class="shrink-0 @md:hidden" title={authorName}>{authorInitials}</span>

						<span
							class="shrink-0 font-normal text-base-content/60 tabular-nums"
							title={dateTimeFormat.format(marker.createdAt)}
						>
							<span class="@max-xs:hidden">{dateFormat.format(marker.createdAt)}</span>
							<span class="@xs:hidden">{yearFormat.format(marker.createdAt)}</span>
						</span>
						{#if updated}
							<span class="shrink-0 font-normal text-base-content/60 tabular-nums @max-sm:hidden">
								Updated <RelativeTime date={marker.updatedAt} compact />
							</span>
						{/if}
					</div>

					<!-- Right next to the timecode, tinted so it reads as a button; the response window opens
					below the list -->
					<div class="flex shrink-0 items-center gap-2">
						<button
							type="button"
							class="btn gap-1 btn-soft px-2 btn-primary btn-xs"
							title="Reply to this marker"
							aria-label="Reply"
							data-guide={active ? "first-review/open-responses" : undefined}
							onclick={() => onrespond?.()}
						>
							<MessageSquareReply size={13} />
							<span class="@max-xs:hidden">Reply</span>
						</button>
						<div class="flex shrink-0 items-center gap-1 font-mono text-[11px]">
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
					</div>
				</div>
			</div>
		{/if}
	</article>
{/if}
