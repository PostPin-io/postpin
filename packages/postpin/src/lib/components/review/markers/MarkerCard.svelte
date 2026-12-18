<script lang="ts">
	import X from "@lucide/svelte/icons/x";
	import Send from "@lucide/svelte/icons/send";
	import LocateFixed from "@lucide/svelte/icons/locate-fixed";
	import Trash from "@lucide/svelte/icons/trash";
	import Pencil from "@lucide/svelte/icons/pencil";
	import Globe from "@lucide/svelte/icons/globe";
	import Lock from "@lucide/svelte/icons/lock";
	import UpdateMarker from "./UpdateMarker.svelte";
	import MarkerView from "./MarkerView.svelte";
	import ReplyAudienceTabs from "./ReplyAudienceTabs.svelte";
	import DeleteResponseButton from "./DeleteResponseButton.svelte";
	import { createResponse, getResponses } from "./markers.remote";
	import { responsesKey } from "./marker-scope.ts";
	import { isInternalNote, replyAudience, responseAuthorName } from "./reply-audience.ts";
	import { useShare } from "../share-context.ts";
	import { useMarkerHistory } from "./marker-history.svelte.ts";
	import type { ReviewMarker } from "./types";
	import type { FrameRate } from "@postpin-io/shared/types/TimelineSnapshot";

	interface Props {
		marker: ReviewMarker;
		startFrame: number;
		frameRate: FrameRate;
		/** Timeline length in frames */
		frameCount: number;
		onclose: () => void;
		/** Opens the position modal for this marker */
		onchangeposition: () => void;
		/** Closes the marker as done, or opens it again */
		onresolve: () => void;
		/** Shows it to the guests of the share links, or stops it */
		onshare: () => void;
		/** The editor instead of the view: the marker opens to be read first, Edit switches */
		editing: boolean;
		/** Edit in the header, or a tap on the title: into the editor */
		onedit: (focusTitle: boolean) => void;
		/** Done: back to the view */
		ondone: () => void;
		/** The cursor goes into the title once the editor has rendered */
		autofocusTitle?: boolean;
		/** The title has the cursor: autofocusTitle is used up */
		onautofocused?: () => void;
	}
	let {
		marker,
		startFrame,
		frameRate,
		frameCount,
		onclose,
		onchangeposition,
		onresolve,
		onshare,
		editing,
		onedit,
		ondone,
		autofocusTitle = false,
		onautofocused,
	}: Props = $props();

	let updateMarkerComponent: UpdateMarker | null = $state(null);
	let deleting = $state(false);

	const markerHistory = useMarkerHistory();
	const getShare = useShare();
	const share = $derived(getShare());

	// Guests read what's shown to them. Not awaited: a card sliding in must not hold up the swipe
	const responsesQuery = $derived(getResponses(responsesKey(marker.id, share?.token)));
	const responses = $derived(responsesQuery.current ?? []);

	// Each card keeps its own draft, so it stays with its marker while swiping
	let reply = $state("");
	let sending = $state(false);
	// Where guests see the marker, a reply goes to them unless "Internal" is picked
	let toGuests = $state(true);
	const audience = $derived(replyAudience(marker, !!share));
	const internal = $derived(audience === "internal" || (audience === "choice" && !toGuests));

	async function send() {
		const content = reply.trim();
		if (!content || sending) return;
		sending = true;
		try {
			// Tracked: a reply may reopen the marker, an undo step
			const sent = createResponse({
				markerId: marker.id,
				content,
				visibleToGuests: audience === "choice" && toGuests,
				shareToken: share?.token,
			});
			await (markerHistory?.track(sent) ?? sent);
			reply = "";
			scrollToNewest = true;
		} finally {
			sending = false;
		}
	}

	// A sent response lands at the bottom, right above the field: scrolled into view once it's there
	let scroller: HTMLElement | null = $state(null);
	let scrollToNewest = $state(false);
	$effect(() => {
		void responses.length;
		if (!scrollToNewest || !scroller) return;
		scrollToNewest = false;
		scroller.scrollTo({ top: scroller.scrollHeight, behavior: "smooth" });
	});

	async function deleteMarker() {
		if (!updateMarkerComponent || deleting) return;
		deleting = true;
		try {
			await updateMarkerComponent.remove();
		} finally {
			deleting = false;
		}
	}

	// iOS opens the keyboard only for a focus inside the tap itself, and the editor isn't there yet:
	// this stand-in field takes the focus now and hands it to the title once the editor has rendered
	let keyboardProxy: HTMLInputElement | null = $state(null);
	function editTitle() {
		keyboardProxy?.focus();
		onedit(true);
	}

	// Saved before the view shows the marker again, so it doesn't show the old text for a moment.
	// Also how the modal leaves the editor (swipe down, Escape)
	let finishing = $state(false);
	export async function done() {
		if (finishing) return;
		finishing = true;
		try {
			await updateMarkerComponent?.save();
		} finally {
			finishing = false;
		}
		ondone();
	}

	/** Moves the marker to another frame, saved together with the other fields */
	export function moveTo(frame: number) {
		updateMarkerComponent?.moveTo(frame);
	}

	const dateTimeFormat = new Intl.DateTimeFormat(undefined, {
		dateStyle: "medium",
		timeStyle: "short",
	});
</script>

<!-- Three columns: the title stays centered whatever sits left and right of it. Edit and Done sit in
the same corner: switching back and forth is one spot for the thumb -->
<header
	class="grid min-h-14 shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-1 border-b border-base-300 px-2 py-2"
>
	<div class="justify-self-start">
		{#if !editing}
			<!-- The editor goes back to the view with Done; out of the modal from there -->
			<button type="button" class="btn btn-square btn-ghost" aria-label="Close" onclick={onclose}>
				<X size={22} />
			</button>
		{:else if marker.canDelete}
			<!-- Only while editing: away from reading and closing it -->
			<button
				type="button"
				class="btn btn-square btn-error"
				title="Delete marker"
				aria-label="Delete marker"
				disabled={deleting}
				onclick={() => void deleteMarker()}
			>
				<Trash size={20} />
			</button>
		{/if}
	</div>
	<h2 class="min-w-0 truncate text-center text-lg font-semibold">
		{editing ? "Edit Marker" : "Marker"}
	</h2>
	<div class="flex items-center gap-1 justify-self-end">
		{#if editing}
			<button
				type="button"
				class="btn btn-primary"
				disabled={finishing}
				onclick={() => void done()}
			>
				Done
			</button>
		{:else}
			<!-- Phones have no hover for the list's globe: sharing is up here -->
			{#if !share && marker.canShare}
				<button
					type="button"
					class="btn btn-square btn-ghost {marker.shared ? 'text-info' : 'text-base-content/50'}"
					title={marker.shared ? "Shared with guests · tap to stop sharing" : "Share with guests"}
					aria-label={marker.shared ? "Stop sharing with guests" : "Share with guests"}
					onclick={onshare}
				>
					<Globe size={20} />
				</button>
			{/if}
			{#if marker.canUpdate}
				<button type="button" class="btn btn-primary" onclick={() => onedit(false)}>
					<Pencil size={18} /> Edit
				</button>
			{/if}
		{/if}
	</div>
</header>

<!-- data-scroller: the modal checks it to tell a scroll from a swipe-down-to-close -->
<div bind:this={scroller} data-scroller class="min-h-0 flex-1 overflow-y-auto overscroll-contain">
	{#if editing}
		<!-- After an undo or redo the editor starts over, or its next autosave would overwrite it -->
		{#key markerHistory?.revision}
			<UpdateMarker
				bind:this={updateMarkerComponent}
				{marker}
				{startFrame}
				{frameRate}
				{frameCount}
				mobile
				{autofocusTitle}
				{onautofocused}
				onclose={() => void done()}
			>
				{#snippet mobileHeaderAction()}
					{#if marker.canUpdate}
						<button
							type="button"
							class="btn btn-square btn-ghost"
							title="Change position"
							aria-label="Change marker position"
							onclick={onchangeposition}
						>
							<LocateFixed size={20} />
						</button>
					{/if}
				{/snippet}
			</UpdateMarker>
		{/key}
	{:else}
		<MarkerView {marker} {startFrame} {frameRate} {onresolve} onedit={editTitle} />
		<section class="flex flex-col gap-3 px-4 pb-4" aria-label="Responses">
			<h3 class="font-semibold">Responses ({responses.length})</h3>
			<!-- Like a chat: oldest first, the newest right above the reply field at the bottom -->
			{#each responses as response (response.id)}
				{@const note = isInternalNote(marker, response, !!share)}
				<div
					class="rounded-box border px-3 py-2 {note
						? 'border-warning/40 bg-warning/10'
						: 'border-base-300 bg-base-200/40'}"
				>
					<p class="break-words whitespace-pre-wrap">{response.content}</p>
					<div class="mt-1 flex items-center gap-1 text-xs text-base-content/60">
						{#if note}<Lock size={11} aria-hidden="true" />{/if}
						<span class="min-w-0 flex-1">
							{responseAuthorName(response)} · {dateTimeFormat.format(response.createdAt)}{note
								? " · Internal"
								: ""}
						</span>
						{#if response.canDelete}
							<DeleteResponseButton
								responseId={response.id}
								visibleToGuests={response.visibleToGuests}
							/>
						{/if}
					</div>
				</div>
			{:else}
				<p class="text-sm text-base-content/60">No responses yet.</p>
			{/each}
		</section>
	{/if}
</div>

{#if marker.canUpdate}
	<input
		bind:this={keyboardProxy}
		type="text"
		class="pointer-events-none fixed top-0 left-0 h-px w-px text-base opacity-0"
		tabindex="-1"
		aria-hidden="true"
	/>
{/if}

<!-- At the bottom like a chat, always at hand while reading. Not while editing, and not for a Viewer:
they read the conversation, they don't take part. data-no-swipe-close: dragging down here mustn't
close the modal and throw away the reply being typed -->
{#if !editing && marker.canRespond}
	<footer
		data-no-swipe-close
		class="flex shrink-0 flex-col gap-2 border-t border-base-300 px-3 py-2"
	>
		{#if audience !== "team"}
			<ReplyAudienceTabs {marker} {audience} bind:toGuests />
		{/if}
		<form
			class="flex items-end gap-2"
			onsubmit={(event) => {
				event.preventDefault();
				void send();
			}}
		>
			<!-- Grows with what's typed, up to a few lines -->
			<textarea
				class="textarea field-sizing-content max-h-32 min-h-11 flex-1 resize-none {internal
					? 'border-warning/50 bg-warning/10'
					: ''}"
				rows="1"
				placeholder={internal ? "Write an internal note…" : "Write a response…"}
				aria-label="Response"
				bind:value={reply}></textarea>
			<button
				type="submit"
				class="btn btn-square btn-primary"
				aria-label="Send response"
				disabled={sending || !reply.trim()}
			>
				{#if sending}<span class="loading loading-sm loading-spinner"></span>{:else}<Send
						size={20}
					/>{/if}
			</button>
		</form>
	</footer>
{/if}
