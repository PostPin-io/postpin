<script lang="ts">
	import Circle from "@lucide/svelte/icons/circle";
	import CircleCheckBig from "@lucide/svelte/icons/circle-check-big";
	import CategoryBadge from "#lib/components/categories/CategoryBadge.svelte";
	import Avatar from "#lib/components/user/Avatar.svelte";
	import { timecodeFormat } from "#lib/components/timecode/timecode-format.svelte.ts";
	import { lastFrameOf } from "@postpin-io/shared/logic/ranges";
	import { markerAuthorName, markerDateTimeFormat } from "./marker-list.ts";
	import type { ReviewMarker } from "./types";
	import type { FrameRate } from "@postpin-io/shared/types/TimelineSnapshot";

	interface Props {
		marker: ReviewMarker;
		startFrame: number;
		frameRate: FrameRate;
		/** Closes the marker as done, or opens it again */
		onresolve: () => void;
		/** A tap on the text: into the editor, the cursor in the title */
		onedit?: () => void;
	}
	let { marker, startFrame, frameRate, onresolve, onedit }: Props = $props();

	const name = $derived(marker.name?.trim() ?? "");
	const description = $derived(marker.description?.trim() ?? "");
	const resolved = $derived(!!marker.resolvedAt);
	const resolverName = $derived(
		marker.resolvedBy?.name ?? marker.resolvedByGuest?.name ?? "Deleted User",
	);
	const authorName = $derived(markerAuthorName(marker));
	const editable = $derived(marker.canUpdate && !!onedit);
</script>

<!-- The phone's marker before editing: read it, answer it, close it. The editor is one tap away
(Edit in the header, or the text itself) -->
<div class="flex flex-col gap-3 p-4">
	<div class="flex flex-wrap items-center gap-2">
		<CategoryBadge category={marker.category} class="badge-md" />
		<span class="font-mono text-xs text-base-content/60 tabular-nums">
			{timecodeFormat.position(marker.frame, frameRate, startFrame)}{#if marker.duration > 0}
				– {timecodeFormat.position(lastFrameOf(marker), frameRate, startFrame)}
				({timecodeFormat.length(marker.duration, frameRate)}){/if}
		</span>
	</div>

	<p class="-mt-1 flex min-w-0 items-center gap-1.5 text-xs text-base-content/60">
		<Avatar
			image={marker.author?.image}
			name={authorName}
			hue={marker.author?.hue ?? null}
			variant={marker.author ? "member" : "guest"}
		/>
		<span class="min-w-0 truncate">{authorName}</span>
		<span aria-hidden="true">·</span>
		<span class="shrink-0 tabular-nums">{markerDateTimeFormat.format(marker.createdAt)}</span>
	</p>

	<!-- The same to-do circle as in the list row, in front of the title: closing is one tap, and
	whether it's done shows right there -->
	<div class="flex items-start gap-1">
		{#if marker.canResolve}
			<button
				type="button"
				class="btn -my-2.5 -ml-3 btn-circle shrink-0 btn-ghost btn-md {resolved
					? 'text-success'
					: 'text-base-content/40'}"
				title={resolved ? `Closed by ${resolverName} · tap to reopen` : "Close marker (done)"}
				aria-label={resolved ? "Reopen marker" : "Close marker"}
				onclick={onresolve}
			>
				{#if resolved}<CircleCheckBig size={24} />{:else}<Circle size={24} />{/if}
			</button>
		{:else if resolved}
			<span
				class="-my-2.5 -ml-3 flex size-12 shrink-0 items-center justify-center text-success"
				title="Closed by {resolverName}"
			>
				<CircleCheckBig size={24} />
			</span>
		{/if}
		{#snippet text()}
			<h3
				class="text-lg leading-snug font-semibold break-words {name
					? ''
					: 'text-base-content/40 italic'} {resolved
					? 'line-through decoration-base-content/40'
					: ''}"
			>
				{name || "Untitled marker"}
			</h3>
		{/snippet}
		{#if editable}
			<button
				type="button"
				class="min-w-0 flex-1 text-left"
				aria-label="Edit the title"
				onclick={onedit}
			>
				{@render text()}
			</button>
		{:else}
			<div class="min-w-0 flex-1">{@render text()}</div>
		{/if}
	</div>

	{#if resolved}
		<p class="-mt-2 text-xs text-success">
			Closed by {resolverName}{marker.resolvedAt
				? ` · ${markerDateTimeFormat.format(marker.resolvedAt)}`
				: ""}
		</p>
	{/if}

	<!-- As in the marker list: every line break starts a paragraph, a blank line adds a bit -->
	{#if description}
		<div class="flex flex-col gap-1.5 leading-relaxed text-base-content/80">
			{#each description.split("\n") as line, index (index)}
				{#if line.trim()}
					<p class="break-words whitespace-pre-wrap">{line}</p>
				{:else}
					<span class="h-1" aria-hidden="true"></span>
				{/if}
			{/each}
		</div>
	{/if}
</div>
