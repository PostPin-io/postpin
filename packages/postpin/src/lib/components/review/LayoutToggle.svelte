<script lang="ts">
	import PanelTop from "@lucide/svelte/icons/panel-top";
	import PanelLeft from "@lucide/svelte/icons/panel-left";
	import type { ReviewLayout } from "./export-view.ts";

	interface Props {
		layout: ReviewLayout;
		onchange: (layout: ReviewLayout) => void;
	}
	let { layout, onchange }: Props = $props();

	const tall = $derived(layout === "tall");
</script>

<!-- One toggle; its icon shows the current layout, the tooltip says where a click goes -->
<button
	type="button"
	class="btn btn-square btn-ghost btn-sm"
	aria-label={tall ? "Layout: video on the left" : "Layout: video on top"}
	title={tall
		? "Video on the left. Switch to video on top (L)"
		: "Video on top. Switch to video on the left, for vertical video (L)"}
	onclick={() => onchange(tall ? "wide" : "tall")}
>
	{#if tall}<PanelLeft size={16} />{:else}<PanelTop size={16} />{/if}
</button>
