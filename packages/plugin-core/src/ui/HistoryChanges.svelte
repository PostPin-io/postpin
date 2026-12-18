<script lang="ts">
	import { formatTimecode, isTimecodeFrame } from "@postpin-io/shared/logic/timecode";
	import type { HistoryMarker } from "@postpin-io/shared/logic/marker-sets";
	import type { ColorPalette } from "../bridge";
	import type { HistoryDetails } from "../history";
	import { colorToHex } from "../colors";
	import {
		historyDetails,
		historyRows,
		changeLabels,
		type HistoryFilter,
		type HistoryRow,
	} from "./markerHistory";

	let {
		data,
		filter,
		palette,
	}: { data: HistoryDetails; filter: HistoryFilter; palette: ColorPalette } = $props();

	const details = $derived(historyDetails(data.detail));
	const changes = $derived(historyRows(data.detail));
	const visible = $derived(changes.rows.filter((row) => filter === "all" || row.kind === filter));
	const pageSize = 100;
	let limit = $state(pageSize);
	const sideName = (side: HistoryRow["side"]) => (side === "postpin" ? "PostPin" : details.host);
	function time(frame: number) {
		return data.frameRate && isTimecodeFrame(frame, data.frameRate)
			? formatTimecode(frame, data.frameRate)
			: `Frame ${frame}`;
	}
	function color(marker: HistoryMarker, side: HistoryRow["side"]) {
		return side === "postpin" ? marker.color : colorToHex(marker.color, palette);
	}

	// Always show the content as it was at the time, including changes to just one field.
	function differences(before: HistoryMarker, after: HistoryMarker) {
		const fields = [
			["Title", before.title, after.title],
			["Note", before.description, after.description],
			["Position", time(before.frame), time(after.frame)],
			["Duration", before.duration, after.duration],
			["Category", before.category, after.category],
			["Color", before.color, after.color],
			["Status", before.resolved ? "Done" : "Open", after.resolved ? "Done" : "Open"],
			["Visibility", before.shared ? "Shared" : "Internal", after.shared ? "Shared" : "Internal"],
		] as const;
		return fields.filter(([, a, b]) => a !== b);
	}
</script>

{#each changes.missing as side}
	<div class="mb-2 rounded-lg bg-base-200 p-3 text-xs">
		<strong>{sideName(side)}</strong> · {details[side]}
		<p class="mt-1 text-base-content/65">Individual changes weren’t recorded for this side.</p>
	</div>
{/each}
<ul class="divide-y divide-base-content/10">
	{#each visible.slice(0, limit) as row}
		{@const marker = row.marker}
		<li class="py-3 wrap-anywhere">
			<div class="mb-1 flex flex-wrap items-center gap-2 text-xs text-base-content/70">
				<span class="size-2 shrink-0 rounded-full" style:background-color={color(marker, row.side)}
				></span>
				<span class="font-mono">{time(marker.frame)}</span>
				{#if details.nle && details.postpin}<span>{sideName(row.side)}</span>{/if}
				<span class="ms-auto capitalize text-base-content/80">{changeLabels[row.kind]}</span>
			</div>
			<h4 class="font-semibold">{marker.title || "Untitled marker"}</h4>
			{#if marker.description && (!row.previous || row.previous.description === marker.description)}
				<p class="mt-0.5 whitespace-pre-wrap text-base-content/80">{marker.description}</p>
			{/if}
			{#if row.previous}
				{#each differences(row.previous, marker) as [label, before, after]}
					<div class="mt-2 text-xs">
						<p class="text-base-content/65">{label}{label === "Duration" ? " (frames)" : ""}</p>
						<div class="mt-1 flex gap-2 whitespace-pre-wrap">
							<span class="w-10 shrink-0 text-base-content/60">Before</span><span
								>{before === "" ? "—" : (before ?? "—")}</span
							>
						</div>
						<div class="mt-1 flex gap-2 whitespace-pre-wrap">
							<span class="w-10 shrink-0 text-base-content/60">After</span><span class="font-medium"
								>{after === "" ? "—" : (after ?? "—")}</span
							>
						</div>
					</div>
				{:else}
					<p class="mt-1 text-xs text-base-content/65">No visible field changes.</p>
				{/each}
			{:else}
				{@const metadata = [
					marker.category,
					marker.duration && `${marker.duration} frames`,
					marker.resolved && "Done",
				]
					.filter(Boolean)
					.join(" · ")}
				{#if metadata}<p class="mt-1 text-xs text-base-content/65">{metadata}</p>{/if}
			{/if}
		</li>
	{/each}
</ul>
{#if visible.length > limit}
	<button type="button" class="btn btn-ghost btn-sm w-full" onclick={() => (limit += pageSize)}
		>Show more ({visible.length - limit} remaining)</button
	>
{/if}
