<script lang="ts">
	import ChevronDown from "@lucide/svelte/icons/chevron-down";
	import type { ComponentProps } from "svelte";
	import ExternalLink from "@lucide/svelte/icons/external-link";
	import DestinationSelectionModal from "./DestinationSelectionModal.svelte";
	import { getBridges } from "./context";

	// A PostPin timeline or export in one line: a button that opens the picker, and one that opens it
	// in the browser
	interface Props {
		mode: "timeline" | "export";
		// what's chosen, e.g. "Harbor Lights › Reel 1"; nothing when nothing is chosen
		label?: string;
		// shown instead of the label when nothing is chosen
		placeholder: string;
		// draws attention to the picker while nothing is chosen
		highlight?: boolean;
		browserUrl?: string;
		disabled?: boolean;
		// data-guide of the tutorial, on the picker button
		guide?: string;
		// a borderless button, e.g. in a lane's head
		ghost?: boolean;
		projects: ComponentProps<typeof DestinationSelectionModal>["projects"];
		selectedProjectId?: string;
		selectedTimelineId?: string;
		selectedExportId?: string;
		onSelect: (projectId: string, timelineId: string, exportId?: string) => void;
		onCreateProject?: (name: string, organizationId?: string) => Promise<string>;
		onCreateTimeline?: (projectId: string, name: string) => Promise<string>;
		// called when the picker opens, to refresh `projects`; the modal doesn't wait for it
		onBeforeChoose?: () => unknown;
	}

	let {
		mode,
		label,
		placeholder,
		highlight = false,
		browserUrl,
		disabled = false,
		guide,
		ghost = false,
		projects,
		selectedProjectId,
		selectedTimelineId,
		selectedExportId,
		onSelect,
		onCreateProject,
		onCreateTimeline,
		onBeforeChoose,
	}: Props = $props();

	const { host } = getBridges();
	let modal: DestinationSelectionModal | null = null;
</script>

<div class="flex min-w-0 items-center gap-1">
	<button
		type="button"
		class={[
			"btn btn-sm min-w-0 flex-1 justify-between gap-1 font-normal",
			highlight ? "btn-primary" : ghost ? "btn-ghost px-1" : "",
		]}
		title={label ?? placeholder}
		aria-label={mode === "timeline" ? "Choose timeline" : "Choose export"}
		data-guide={guide}
		{disabled}
		onclick={() => {
			onBeforeChoose?.();
			modal?.open();
		}}
	>
		<span class={["truncate", !label && !highlight && "text-base-content/60"]}>
			{label ?? placeholder}
		</span>
		<ChevronDown class="size-3.5 shrink-0 opacity-60" />
	</button>
	{#if browserUrl}
		<button
			type="button"
			class="btn btn-ghost btn-sm btn-square shrink-0"
			title="Open in the browser"
			aria-label="Open in the browser"
			onclick={() => host.openInBrowser(browserUrl)}
		>
			<ExternalLink size={14} />
		</button>
	{/if}
</div>

<DestinationSelectionModal
	bind:this={modal}
	{projects}
	{mode}
	{selectedProjectId}
	{selectedTimelineId}
	{selectedExportId}
	{onSelect}
	{onCreateProject}
	{onCreateTimeline}
/>
