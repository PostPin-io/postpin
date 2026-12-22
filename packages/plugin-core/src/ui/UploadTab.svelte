<script module lang="ts">
	/** What the last Render & Upload did, shown until the next one */
	export interface UploadResult {
		exportName: string;
		/** the new export in the web app */
		url: string;
		/** where the disk render landed, when there was one */
		diskPath: string | null;
	}
</script>

<script lang="ts">
	import CircleCheck from "@lucide/svelte/icons/circle-check";
	import ExternalLink from "@lucide/svelte/icons/external-link";
	import HardDrive from "@lucide/svelte/icons/hard-drive";
	import Upload from "@lucide/svelte/icons/upload";
	import X from "@lucide/svelte/icons/x";
	import type { ComponentProps } from "svelte";
	import { formatTimecode } from "@postpin-io/shared/logic/timecode";
	import type { RenderProgress, RenderRangeInfo, UploadProgress } from "../bridge";
	import type { RangeChoice } from "../renderRange";
	import DestinationPicker from "./DestinationPicker.svelte";
	import ProgressBars from "./ProgressBars.svelte";
	import { getBridges } from "./context";

	// Render & Upload: where the export goes, its name, the extra render to disk, and the button at
	// the bottom, which the progress replaces while it runs
	interface Props {
		target: {
			project: { id: string; name: string };
			timeline: { id: string; name: string };
		} | null;
		projects: ComponentProps<typeof DestinationPicker>["projects"];
		onSelect: (projectId: string, timelineId: string) => void;
		onBeforeChoose: () => unknown;
		onCreateProject: (name: string, organizationId?: string) => Promise<string>;
		onCreateTimeline: (projectId: string, name: string) => Promise<string>;
		exportName: string;
		namePlaceholder: string;
		// the program can render to disk (Capabilities.renderToDisk)
		canRenderToDisk: boolean;
		diskOn: boolean;
		// what the disk render does, e.g. "H.264 Master → /Volumes/Masters"
		diskSummary: string | null;
		// why the disk render can't run like this
		diskProblem: string | null;
		canEditDisk: boolean;
		onDiskSettings: () => void;
		// the part of the timeline to render, null when the program can't render a part
		range: {
			hostLabel: string;
			// what stands in for In and Out points there, null for In/Out (see hosts.ts)
			inOutName: string | null;
			// null until the program answered
			info: RenderRangeInfo | null;
			choice: RangeChoice;
			// what renders, e.g. "Renders 01:00:10:00 – 01:02:00:00 (1:50)"
			note: string | null;
			// why the typed range can't render
			problem: string | null;
			onUseInOut: (on: boolean) => void;
			onField: (field: "inText" | "outText", text: string) => void;
		} | null;
		// any action runs
		busy: boolean;
		rendering: boolean;
		renderProgress: RenderProgress | null;
		transcodeProgress: number | null;
		uploadProgress: UploadProgress | null;
		diskRenderProgress: RenderProgress | null;
		// what the running render does now
		step: string | null;
		canRender: boolean;
		// why the button is disabled
		hint: string | null;
		onRender: () => void;
		result: UploadResult | null;
		error: string | null;
		warning: string | null;
		onDismiss: () => void;
	}

	let {
		target,
		projects,
		onSelect,
		onBeforeChoose,
		onCreateProject,
		onCreateTimeline,
		exportName = $bindable(),
		namePlaceholder,
		canRenderToDisk,
		diskOn,
		diskSummary,
		diskProblem,
		canEditDisk,
		onDiskSettings,
		range,
		busy,
		rendering,
		renderProgress,
		transcodeProgress,
		uploadProgress,
		diskRenderProgress,
		step,
		canRender,
		hint,
		onRender,
		result,
		error,
		warning,
		onDismiss,
	}: Props = $props();

	const { host } = getBridges();

	// With the program's In and Out points the fields show them, else what an empty field stands for
	const timecode = (frame: number) =>
		range?.info ? formatTimecode(frame, range.info.frameRate) : "";
	const inOut = $derived(range?.choice.useInOut ? (range.info?.inOut ?? null) : null);
	const inPlaceholder = $derived(range?.info ? timecode(range.info.timeline.start) : "Start");
	const outPlaceholder = $derived(range?.info ? timecode(range.info.timeline.end - 1) : "End");

	// Edits are live. Plain Enter finishes the field without starting a render.
	function finishField(event: KeyboardEvent & { currentTarget: HTMLInputElement }) {
		if (
			event.key !== "Enter" ||
			event.isComposing ||
			event.metaKey ||
			event.ctrlKey ||
			event.altKey ||
			event.shiftKey
		)
			return;
		event.preventDefault();
		if (event.currentTarget.getAttribute("aria-invalid") !== "true") event.currentTarget.blur();
	}

	const heading = "text-xs font-semibold uppercase tracking-wide text-base-content/50";
</script>

<div class="flex flex-1 flex-col">
	<div class="flex flex-1 flex-col gap-3 p-4">
		<!-- one section per topic, a line between them -->
		<div class="flex flex-col divide-y divide-base-content/10">
			<section class="flex flex-col gap-2 py-3 first:pt-0" aria-labelledby="upload-destination">
				<h3 id="upload-destination" class={heading}>Destination</h3>
				<div class="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-2">
					<span class="text-sm text-base-content/60">To</span>
					<div data-guide="sync-to-nle/upload-to">
						<DestinationPicker
							mode="timeline"
							label={target ? `${target.project.name} › ${target.timeline.name}` : undefined}
							placeholder="Choose a PostPin timeline…"
							highlight={!target}
							disabled={busy}
							browserUrl={target
								? `/projects/${target.project.id}/timelines/${target.timeline.id}/exports`
								: undefined}
							{projects}
							selectedProjectId={target?.project.id}
							selectedTimelineId={target?.timeline.id}
							{onSelect}
							{onBeforeChoose}
							{onCreateProject}
							{onCreateTimeline}
						/>
					</div>

					<label for="export-name" class="text-sm text-base-content/60">Name</label>
					<input
						id="export-name"
						type="text"
						class="input input-sm w-full"
						maxlength={100}
						placeholder={namePlaceholder}
						disabled={busy}
						bind:value={exportName}
						onkeydown={finishField}
					/>
				</div>
			</section>

			{#if range}
				<section
					class="flex min-w-0 flex-col gap-2 py-3"
					aria-labelledby="upload-range"
					data-guide="sync-to-nle/render-range"
				>
					<h3 id="upload-range" class={heading}>Range</h3>
					<label class="flex cursor-pointer items-center gap-2 text-sm">
						<input
							type="checkbox"
							class="toggle toggle-sm toggle-primary"
							checked={range.choice.useInOut}
							disabled={busy}
							onchange={(e) => range.onUseInOut(e.currentTarget.checked)}
						/>
						Use {range.inOutName ?? "In/Out"} from {range.hostLabel}
					</label>
					<div class="flex items-center gap-2">
						<label class="flex min-w-0 flex-1 items-center gap-1.5">
							<span class="text-xs text-base-content/60">In</span>
							<input
								type="text"
								class="input input-sm w-full min-w-0 font-mono"
								aria-label="In timecode"
								aria-invalid={!!range.problem?.startsWith("In ")}
								placeholder={inPlaceholder}
								disabled={busy || range.choice.useInOut}
								value={range.choice.useInOut
									? inOut
										? timecode(inOut.start)
										: ""
									: range.choice.inText}
								oninput={(e) => range.onField("inText", e.currentTarget.value)}
								onkeydown={finishField}
							/>
						</label>
						<label class="flex min-w-0 flex-1 items-center gap-1.5">
							<span class="text-xs text-base-content/60">Out</span>
							<input
								type="text"
								class="input input-sm w-full min-w-0 font-mono"
								aria-label="Out timecode"
								aria-invalid={!!range.problem && !range.problem.startsWith("In ")}
								placeholder={outPlaceholder}
								disabled={busy || range.choice.useInOut}
								value={range.choice.useInOut
									? inOut
										? timecode(inOut.end - 1)
										: ""
									: range.choice.outText}
								oninput={(e) => range.onField("outText", e.currentTarget.value)}
								onkeydown={finishField}
							/>
						</label>
					</div>
					{#if range.problem}
						<p class="text-xs text-warning">{range.problem}</p>
					{:else if range.note}
						<p class="text-xs text-base-content/60">{range.note}</p>
					{/if}
					{#if range.info?.renderWarning}
						<p class="text-xs text-warning">{range.info.renderWarning}</p>
					{/if}
				</section>
			{/if}

			{#if canRenderToDisk}
				<section class="flex flex-col gap-1 py-3" aria-labelledby="upload-disk">
					<h3 id="upload-disk" class={heading}>Additional render</h3>
					<button
						type="button"
						class="btn btn-ghost btn-sm -mx-3 h-auto min-h-8 justify-start gap-2 py-1 text-left font-normal"
						data-guide="sync-to-nle/render-to-disk"
						aria-label="Render to disk settings"
						disabled={!canEditDisk}
						onclick={onDiskSettings}
					>
						<HardDrive size={14} class="shrink-0" />
						<span class="min-w-0">
							Also render to disk:
							<strong class={[diskOn ? "" : "font-normal text-base-content/60"]}>
								{diskOn ? "on" : "off"}
							</strong>
							{#if diskOn && diskSummary}
								<span class="block truncate text-xs text-base-content/60">{diskSummary}</span>
							{/if}
						</span>
					</button>
					{#if diskProblem}
						<p class="text-xs text-warning">{diskProblem}</p>
					{/if}
				</section>
			{/if}
		</div>

		{#if result}
			<div role="status" class="alert alert-soft alert-success items-start text-sm">
				<CircleCheck class="size-4 shrink-0" />
				<div class="flex min-w-0 flex-col gap-1">
					<span>Uploaded “{result.exportName}”. PostPin is processing it.</span>
					{#if result.diskPath}
						<span class="break-all text-xs opacity-80">Rendered to {result.diskPath}</span>
					{/if}
					<button
						type="button"
						class="btn btn-xs self-start"
						onclick={() => host.openInBrowser(result.url)}
					>
						Open in the browser <ExternalLink size={12} />
					</button>
				</div>
				<button
					type="button"
					class="btn btn-ghost btn-xs btn-square"
					aria-label="Dismiss"
					onclick={onDismiss}
				>
					<X size={14} />
				</button>
			</div>
		{/if}
		{#if warning}
			<div role="alert" class="alert alert-warning text-sm">
				<span class="whitespace-pre-line">{warning}</span>
			</div>
		{/if}
		{#if error}
			<div role="alert" class="alert alert-error text-sm"><span>{error}</span></div>
		{/if}
	</div>

	<div class="sticky bottom-0 flex flex-col gap-2 border-t border-base-content/10 bg-base-100 p-4">
		{#if rendering}
			<ProgressBars {renderProgress} {transcodeProgress} {uploadProgress} {diskRenderProgress} />
			{#if step}
				<p class="text-center text-sm text-base-content/60">{step}</p>
			{/if}
		{:else}
			<button
				type="button"
				class="btn btn-primary btn-block"
				data-guide="sync-to-nle/render-upload"
				aria-keyshortcuts="Control+Enter Meta+Enter"
				title="Render & Upload (Ctrl+Enter / ⌘+Enter)"
				disabled={!canRender}
				onclick={onRender}
			>
				<Upload size={16} /> Render & Upload
			</button>
			{#if hint}
				<p class="text-center text-xs text-base-content/60">{hint}</p>
			{/if}
		{/if}
	</div>
</div>
