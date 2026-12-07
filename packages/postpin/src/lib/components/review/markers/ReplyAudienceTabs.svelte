<script lang="ts">
	import Eye from "@lucide/svelte/icons/eye";
	import Lock from "@lucide/svelte/icons/lock";
	import { guestRecipients, type ReplyAudience } from "./reply-audience.ts";
	import type { ReviewMarker } from "./types";

	interface Props {
		marker: ReviewMarker;
		audience: ReplyAudience;
		/** "choice": the "Reply to …" tab is open, else "Internal" */
		toGuests?: boolean;
	}
	let { marker, audience, toGuests = $bindable(true) }: Props = $props();

	const recipients = $derived(guestRecipients(marker));
</script>

<!-- Above the reply field: whom it goes to. Nothing where only the team ever reads it -->
{#if audience === "choice"}
	<div class="flex flex-col gap-1">
		<div role="tablist" class="tabs tabs-box w-fit tabs-xs" aria-label="Who reads the reply">
			<button
				type="button"
				role="tab"
				class="tab gap-1 {toGuests ? 'tab-active' : ''}"
				aria-selected={toGuests}
				onclick={() => (toGuests = true)}
			>
				<Eye size={12} /> Reply to {recipients}
			</button>
			<button
				type="button"
				role="tab"
				class="tab gap-1 {toGuests ? '' : 'tab-active'}"
				aria-selected={!toGuests}
				onclick={() => (toGuests = false)}
			>
				<Lock size={12} /> Internal
			</button>
		</div>
		<p class="text-xs {toGuests ? 'text-info' : 'text-base-content/60'}">
			{#if toGuests}
				{#if marker.shared}
					The guests of the share links see this reply
				{:else if marker.guest?.name}
					{marker.guest.name} (guest) sees this reply
				{:else}
					The guest sees this reply
				{/if}
			{:else}
				Only the team sees this note
			{/if}
		</p>
	</div>
{:else if audience === "internal"}
	<p class="flex items-center gap-1 text-xs text-base-content/60">
		<Lock size={12} /> Internal note: only the team sees it
	</p>
{:else if audience === "guest"}
	<p class="text-xs text-base-content/60">
		{marker.shared ? "The team and the other guests see your reply" : "The team sees your reply"}
	</p>
{/if}
