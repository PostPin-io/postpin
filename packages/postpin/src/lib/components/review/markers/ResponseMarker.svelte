<script lang="ts">
	import { createResponse } from "./markers.remote";
	import CategoryBadge from "../../categories/CategoryBadge.svelte";
	import ArrowLeft from "@lucide/svelte/icons/arrow-left";
	import Send from "@lucide/svelte/icons/send";
	import type { ReviewMarker } from "./types";
	import { signalGuide } from "../../guides/guide-signals.svelte.ts";
	import { useMarkerHistory } from "./marker-history.svelte.ts";
	import { useShare } from "../share-context.ts";
	import ReplyAudienceTabs from "./ReplyAudienceTabs.svelte";
	import { replyAudience } from "./reply-audience.ts";

	interface Props {
		marker: ReviewMarker;
		onclose: () => void;
	}
	let { marker, onclose }: Props = $props();
	const markerHistory = useMarkerHistory();
	const getShare = useShare();
	const share = $derived(getShare());

	let content = $state("");
	let sending = $state(false);
	// Where guests see the marker, a reply goes to them unless "Internal" is picked
	let toGuests = $state(true);
	const audience = $derived(replyAudience(marker, !!share));
	const internal = $derived(audience === "internal" || (audience === "choice" && !toGuests));
	let textarea: HTMLTextAreaElement | null = null;

	export function focusInput() {
		textarea?.focus();
	}

	async function send() {
		const text = content.trim();
		if (!text || sending) return;
		sending = true;
		try {
			// Tracked: a reply may reopen the marker, an undo step
			const sent = createResponse({
				markerId: marker.id,
				content: text,
				visibleToGuests: audience === "choice" && toGuests,
				shareToken: share?.token,
			});
			await (markerHistory?.track(sent) ?? sent);
			content = "";
			signalGuide("first-review", "reply");
		} finally {
			sending = false;
		}
	}

	function onkeydown(event: KeyboardEvent) {
		if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
			event.preventDefault();
			void send();
		}
	}
</script>

<!-- At least as tall as the pane, taller once the reply field reaches its minimum: the pane scrolls
then, instead of the form spilling out of the card -->
<section class="card mx-1 min-h-full border border-base-300 bg-base-200 shadow-sm">
	<div class="card-body gap-3 p-4">
		<div class="flex shrink-0 items-center gap-2">
			<button
				type="button"
				class="btn btn-square btn-ghost"
				title="Back to editor"
				aria-label="Back to marker editor"
				onclick={() => onclose?.()}
			>
				<ArrowLeft size={20} />
			</button>
			<h2 class="card-title text-base">Responses</h2>
			<CategoryBadge category={marker.category} class="badge-sm" />
		</div>

		<form
			class="flex flex-1 flex-col gap-2"
			data-guide="first-review/reply"
			onsubmit={(e) => {
				e.preventDefault();
				void send();
			}}
		>
			<ReplyAudienceTabs {marker} {audience} bind:toGuests />
			<!-- Fills the card and gives the room back when the pane is dragged smaller, down to
			about two lines, like the marker description: the tabs and the footer keep their height -->
			<textarea
				bind:this={textarea}
				class="textarea min-h-16 w-full flex-1 resize-none {internal
					? 'border-warning/50 bg-warning/10'
					: ''}"
				rows="2"
				placeholder={internal ? "Write an internal note…" : "Write a response…"}
				bind:value={content}
				{onkeydown}></textarea>
			<div class="flex shrink-0 items-center justify-between gap-2">
				<span class="text-xs text-base-content/60 pointer-coarse:invisible"
					>⌘/Ctrl + Enter to send</span
				>
				<button type="submit" class="btn btn-primary btn-sm" disabled={sending || !content.trim()}>
					{#if sending}<span class="loading loading-xs loading-spinner"></span>{:else}<Send
							size={16}
						/>{/if}
				</button>
			</div>
		</form>
	</div>
</section>
