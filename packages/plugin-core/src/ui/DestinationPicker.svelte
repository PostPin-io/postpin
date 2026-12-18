<script lang="ts">
	import ChevronDown from "@lucide/svelte/icons/chevron-down";
	import type { ComponentProps, Snippet } from "svelte";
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
		// draws attention to the picker while nothing is chosen: a primary button, or as a heading
		// (ghost) the placeholder in the primary colour
		highlight?: boolean;
		browserUrl?: string;
		disabled?: boolean;
		// data-guide of the tutorial, on the picker button
		guide?: string;
		// a heading rather than a field, e.g. in a lane's head: borderless and only as wide as its
		// text, so the chevron stays at the name
		ghost?: boolean;
		// before the label, inside the button, e.g. the PostPin logo in a lane's head
		icon?: Snippet;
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
		icon,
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

	// Opens the picker from elsewhere, e.g. a button in an empty list
	export function open() {
		onBeforeChoose?.();
		modal?.open();
	}
</script>

<div class="flex min-w-0 items-center gap-1">
	<button
		type="button"
		class={[
			"btn btn-sm min-w-0",
			ghost
				? "btn-ghost -ms-1 max-w-full justify-start gap-1.5 px-1 text-sm font-semibold"
				: ["flex-1 justify-between gap-1 font-normal", highlight && "btn-primary"],
		]}
		title={label ?? placeholder}
		aria-label={mode === "timeline" ? "Choose timeline" : "Choose export"}
		data-guide={guide}
		{disabled}
		onclick={open}
	>
		{@render icon?.()}
		<span
			class={["truncate", !label && (highlight ? ghost && "text-primary" : "text-base-content/60")]}
		>
			{label ?? placeholder}
		</span>
		<ChevronDown class="size-3.5 shrink-0 opacity-60" />
	</button>
	{#if browserUrl}
		<button
			type="button"
			class={["btn btn-ghost btn-sm btn-square shrink-0", ghost && "ms-auto"]}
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
