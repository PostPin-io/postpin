<script lang="ts">
	// The rarely needed actions on an export's timeline data, behind a ⋯ in the player bar. Unlike the
	// playback settings they change the export for everyone. The cut sensitivity is picked right in
	// the menu; the import, with its drop zone and result, opens a dialog.
	// Web uploads: the team picks how sensitive the cut detection splits the video into shots, or
	// imports timeline data (EDL, FCPXML) as a new timeline or markers. Plugin exports: their
	// timeline is the editing software's, only markers can be imported (e.g. from a colleague who
	// works without the plugin). Subtitles (SRT, WebVTT), for any export: as a subtitle track shown
	// over the video, or as markers.
	import Ellipsis from "@lucide/svelte/icons/ellipsis";
	import Clapperboard from "@lucide/svelte/icons/clapperboard";
	import Captions from "@lucide/svelte/icons/captions";
	import Diamond from "@lucide/svelte/icons/diamond";
	import Scissors from "@lucide/svelte/icons/scissors";
	import FileUp from "@lucide/svelte/icons/file-up";
	import PopoverSection from "../PopoverSection.svelte";
	import SegmentedControl from "../SegmentedControl.svelte";
	import CircleCheck from "@lucide/svelte/icons/circle-check";
	import { CUT_LEVEL_LABELS, type CutLevel } from "@postpin-io/shared/logic/web-upload";
	import type { FrameRate } from "@postpin-io/shared/types/TimelineSnapshot";
	import { tick } from "svelte";
	import { CUT_LIST_FORMATS, iconDrop, importedMarkersText } from "#lib/upload/cut-list-file.ts";
	import { setCutSensitivity } from "./cuts.remote.ts";
	import Trash2 from "@lucide/svelte/icons/trash-2";
	import SubtitleImport from "./SubtitleImport.svelte";
	import { deleteSubtitleTrack } from "./subtitles.remote.ts";
	import TimelineDataImport, {
		type ImportMode,
		type ImportResult,
	} from "./TimelineDataImport.svelte";

	interface Cuts {
		level: CutLevel;
		/** The cut detection ran, so its scores can be cut at another level */
		detected: boolean;
		/** May replace the timeline: pick a level or import a new one (once `ready`) */
		canChange: boolean;
		/** The tracks come from the cut list uploaded with the video; nothing is estimated then */
		from: "edl" | "fcpxml" | null;
		clipCount: number;
		trackCount: number;
		/** A cut list came with the video, but the worker couldn't use it: why */
		error: string | null;
	}
	interface Props {
		exportId: string;
		/** Web uploads only; plugin exports keep the editing software's timeline */
		cuts: Cuts | null;
		/** May write markers, so may import them (into a web upload once `ready`) */
		canImportMarkers: boolean;
		/** The video is processed: a web upload's timeline can only change after that */
		ready: boolean;
		/** May add and remove subtitle tracks: they change the export for everyone (upload right) */
		canEditSubtitles: boolean;
		/** The export's subtitle tracks */
		subtitleTracks: { id: string; name: string; cues: unknown[] }[];
		/** The timeline's, to check imported timeline data against before it is sent */
		frameRate: FrameRate;
		/** Markers imported from timeline data, by format */
		importedMarkers: Record<"edl" | "fcpxml" | "subtitles", number> | null;
		/** Called after the shots or markers changed; shot thumbnails follow a moment later */
		onchanged: () => void | Promise<void>;
		btnSize: string;
		iconSize: number;
		/** The import is desktop-only: timeline data comes from an editing software on a computer */
		mobile: boolean;
	}
	let {
		exportId,
		cuts,
		canImportMarkers,
		ready,
		canEditSubtitles,
		subtitleTracks,
		frameRate,
		importedMarkers,
		onchanged,
		btnSize,
		iconSize,
		mobile,
	}: Props = $props();

	const FORMATS = CUT_LIST_FORMATS;
	const LEVELS = ["sensitive", "medium", "insensitive", "none"] as const;
	const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
	const markersText = $derived(importedMarkersText(importedMarkers));

	// Two imports, shown apart so it's clear both exist: a new timeline (its markers come along)
	// needs the upload right (Editor access), markers the marker one (Reviewer access). A file
	// dropped on the ⋯ may be either.
	const timelineUnavailable = $derived(
		!cuts
			? "The plugin brings the timeline"
			: mobile
				? "On a computer"
				: !cuts.canChange
					? "Needs Editor access"
					: !ready
						? "Once the video is processed"
						: undefined,
	);
	const markersUnavailable = $derived(
		mobile
			? "On a computer"
			: !canImportMarkers
				? "Needs Reviewer access"
				: cuts && !ready
					? "Once the video is processed"
					: undefined,
	);
	const trackUnavailable = $derived(
		mobile
			? "On a computer"
			: !canEditSubtitles
				? "Needs Editor access"
				: cuts && !ready
					? "Once the video is processed"
					: undefined,
	);
	// subtitles go in as a track or as markers: the entry is there while either may be added
	const subtitlesUnavailable = $derived(trackUnavailable && markersUnavailable);
	const droppableModes = $derived<ImportMode[]>([
		...(timelineUnavailable ? [] : (["tracks"] as const)),
		...(markersUnavailable ? [] : (["markers"] as const)),
	]);
	// What can't be done right now stays in the menu, greyed out with the reason
	const cutsUnavailable = $derived(
		!cuts
			? "The plugin brings the timeline"
			: !cuts.canChange
				? "Needs Editor access"
				: !ready
					? "Once the video is processed"
					: undefined,
	);

	const uid = $props.id();
	let menu = $state<HTMLElement>();
	let dialog = $state<HTMLDialogElement>();
	/** "dropped": a file on the ⋯, where what it brings decides */
	let importKind = $state<"timeline" | "markers" | "subtitles" | "dropped">("timeline");
	const importModes = $derived<ImportMode[]>(
		importKind === "timeline"
			? ["tracks"]
			: importKind === "dropped"
				? droppableModes
				: ["markers"],
	);
	// every opening starts the import over: no subtitles left waiting from the last time
	let importSession = $state(0);

	async function openImport(kind: typeof importKind) {
		menu?.hidePopover();
		importKind = kind;
		importSession++;
		dialog?.showModal();
		await tick();
	}

	// A file dropped on the ⋯ opens the import and is imported right away; subtitles open their
	// own import, which shows them and asks how first
	let importer: ReturnType<typeof TimelineDataImport> | null = $state(null);
	let subtitleImporter: ReturnType<typeof SubtitleImport> | null = $state(null);
	let iconDragging = $state(false);
	const onIcon = iconDrop({
		enabled: () => droppableModes.length > 0 || !subtitlesUnavailable,
		frameRate: () => frameRate,
		ondragging: (d) => (iconDragging = d),
		ondropped: async (pending) => {
			imported = null;
			const read = await pending;
			if (read?.ok && read.subtitles && !subtitlesUnavailable) {
				await openImport("subtitles");
				subtitleImporter?.importFrom(read);
				return;
			}
			await openImport("dropped");
			await importer?.importFrom(Promise.resolve(read));
		},
	});

	let deleting = $state<string | null>(null);
	async function removeTrack(id: string) {
		deleting = id;
		try {
			await deleteSubtitleTrack({ exportId, trackId: id });
		} finally {
			deleting = null;
		}
	}

	/** After an import the dialog only says so; it starts over once it is opened again */
	let imported = $state<ImportResult | null>(null);
	let saving = $state<CutLevel | null>(null);
	let error = $state<string | null>(null);
	/** With a cut list's timeline, a level replaces it: asked back first, the list is gone after */
	let confirmLevel = $state<CutLevel | null>(null);

	async function choose(level: CutLevel) {
		// the level of the estimate stays in the snapshot while a list is used: picking it replaces the list
		if (!cuts || (level === cuts.level && !cuts.from) || saving) return;
		confirmLevel = null;
		saving = level;
		error = null;
		try {
			await setCutSensitivity({ exportId, level });
			await onchanged();
		} catch (e) {
			error = (e as { body?: { message?: string } })?.body?.message ?? "Could not change the cuts";
		} finally {
			saving = null;
		}
	}
</script>

<button
	type="button"
	class="btn relative btn-square btn-ghost {btnSize} {iconDragging
		? 'btn-active outline-2 outline-primary outline-dashed'
		: ''}"
	popovertarget="timeline-data-{uid}"
	style:anchor-name="--timeline-data-{uid}"
	title="Cuts and import"
	aria-label="Cuts and import"
	{...onIcon}
>
	<Ellipsis size={iconSize} />
	{#if cuts?.error}
		<span class="absolute top-0.5 right-0.5 size-1.5 rounded-full bg-warning" aria-hidden="true"
		></span>
	{/if}
</button>

<div
	bind:this={menu}
	id="timeline-data-{uid}"
	popover="auto"
	style:position-anchor="--timeline-data-{uid}"
	ontoggle={(e) => {
		if (e.newState !== "closed") return;
		confirmLevel = null;
		error = null;
	}}
	class="timeline-data-menu m-0 w-80 max-w-[calc(100vw-1rem)] rounded-box bg-base-100 p-0 text-sm text-base-content shadow-lg"
>
	<div class="divide-y divide-base-300">
		<!-- Where the shots come from, then how sensitive the detection splits them -->
		<PopoverSection
			label={cuts?.from ? `Timeline from the ${FORMATS[cuts.from]}` : "Cut detection"}
			icon={Scissors}
			unavailable={cutsUnavailable}
			detail={cuts ? cutsDetail : undefined}
		>
			{#if cuts?.from && !cutsUnavailable}
				<p class="mb-2 text-xs text-base-content/60">Or detect the cuts from the video:</p>
			{/if}
			{@render levelPicker(cutsUnavailable ? null : cuts)}
		</PopoverSection>
		<PopoverSection label="Import from a file" icon={FileUp}>
			<ul class="menu -mx-2 -mb-1 w-auto p-0">
				<li class:menu-disabled={!!timelineUnavailable}>
					<button
						type="button"
						disabled={!!timelineUnavailable}
						onclick={() => void openImport("timeline")}
					>
						<Clapperboard size={16} />
						<span class="flex-1">Timeline</span>
						{#if timelineUnavailable}<span class="text-xs">{timelineUnavailable}</span>{/if}
					</button>
				</li>
				<li class:menu-disabled={!!markersUnavailable}>
					<button
						type="button"
						disabled={!!markersUnavailable}
						onclick={() => void openImport("markers")}
					>
						<Diamond size={16} />
						<span class="flex-1">Markers</span>
						{#if markersUnavailable}<span class="text-xs">{markersUnavailable}</span>{/if}
					</button>
				</li>
				<!-- Subtitles: a track over the video, or markers -->
				<li class:menu-disabled={!!subtitlesUnavailable}>
					<button
						type="button"
						disabled={!!subtitlesUnavailable}
						onclick={() => void openImport("subtitles")}
					>
						<Captions size={16} />
						<span class="flex-1">Subtitles</span>
						{#if subtitlesUnavailable}<span class="text-xs">{subtitlesUnavailable}</span>{/if}
					</button>
				</li>
			</ul>
		</PopoverSection>
	</div>
</div>

<dialog class="modal" bind:this={dialog} onclose={() => (imported = null)}>
	<div class="modal-box max-w-lg text-sm">
		{#if imported}
			<div class="flex flex-col items-center gap-2 py-3 text-center" role="status">
				<CircleCheck size={32} class="text-success" />
				<p class="font-semibold">{imported.title}</p>
				<p class="text-xs text-base-content/60">{imported.detail}</p>
			</div>
			<div class="modal-action">
				<button type="button" class="btn btn-sm" onclick={() => dialog?.close()}>Done</button>
			</div>
		{:else}
			<h3 class="text-lg font-bold">
				{importKind === "timeline"
					? "Import timeline"
					: importKind === "markers"
						? "Import markers"
						: importKind === "subtitles"
							? "Import subtitles"
							: "Import timeline data"}
			</h3>
			{#if importKind === "subtitles"}<div class="mb-4"></div>{:else}
				<p class="mt-1 mb-4 text-base-content/60">
					{#if importKind === "timeline"}
						The clips of an EDL or FCPXML {cuts?.from ? "replace" : "become"} the timeline: exact cuts
						instead of estimated ones. Its markers come along.
					{:else if importKind === "markers"}
						The markers of an EDL or FCPXML are added to this export; its clips are left out.
						{#if markersText}{markersText.count} imported so far.{/if}
					{:else if importModes.includes("tracks")}
						An EDL or FCPXML with clips {cuts?.from ? "replaces" : "becomes"} the timeline, its markers
						come along. A file with only markers adds them.
					{:else}
						The markers of an EDL or FCPXML are added to this export.
					{/if}
				</p>
			{/if}
			{#key importSession}
				{#if importKind === "subtitles"}
					<SubtitleImport
						bind:this={subtitleImporter}
						{exportId}
						{frameRate}
						{trackUnavailable}
						{markersUnavailable}
						{onchanged}
						onimported={(result) => (imported = result)}
					/>
				{:else}
					<TimelineDataImport
						bind:this={importer}
						{exportId}
						{frameRate}
						modes={importModes}
						replaces={!!cuts?.from}
						{onchanged}
						onimported={(result) => (imported = result)}
					/>
				{/if}
			{/key}
			{#if importKind === "subtitles" && subtitleTracks.length > 0}
				<!-- The tracks there are; removing one takes it off the video for everyone -->
				<div class="mt-4 border-t border-base-300 pt-3">
					<p class="mb-1 text-xs font-semibold text-base-content/70">Subtitles on this export</p>
					<ul class="flex flex-col">
						{#each subtitleTracks as track (track.id)}
							<li class="flex items-center gap-2 py-1 text-xs">
								<Captions size={14} class="shrink-0 text-base-content/60" />
								<span class="min-w-0 flex-1 truncate">{track.name}</span>
								<span class="text-base-content/50">{plural(track.cues.length, "subtitle")}</span>
								{#if canEditSubtitles}
									<button
										type="button"
										class="btn btn-square btn-ghost btn-xs"
										title="Remove these subtitles"
										aria-label="Remove {track.name}"
										disabled={deleting === track.id}
										onclick={() => void removeTrack(track.id)}
									>
										{#if deleting === track.id}<span class="loading loading-xs loading-spinner"
											></span>{:else}<Trash2 size={14} />{/if}
									</button>
								{/if}
							</li>
						{/each}
					</ul>
				</div>
			{/if}
			<div class="modal-action">
				<button type="button" class="btn btn-sm" onclick={() => dialog?.close()}>Cancel</button>
			</div>
		{/if}
	</div>
	<form method="dialog" class="modal-backdrop"><button>close</button></form>
</dialog>

{#snippet cutsDetail()}
	{#if cuts}
		{plural(cuts.clipCount, "video clip")} on {plural(cuts.trackCount, "track")}
		{#if cuts.error}
			<p class="mt-1 text-warning" role="status">Timeline data not used: {cuts.error}</p>
		{/if}
	{/if}
{/snippet}

<!-- The sensitivity of the cut detection; with a cut list's timeline no level is the current one.
Without `cuts` (nothing to pick right now) all levels are greyed out -->
{#snippet levelPicker(cuts: Cuts | null)}
	<SegmentedControl
		label="Cut sensitivity"
		options={LEVELS.map((level) => ({
			value: level,
			label: CUT_LEVEL_LABELS[level],
			disabled: !!saving || (!!cuts && !cuts.detected && level !== "none"),
			busy: saving === level,
		}))}
		value={confirmLevel ?? (cuts && !cuts.from ? cuts.level : undefined)}
		disabled={!cuts}
		onselect={(level) => (cuts?.from ? (confirmLevel = level) : void choose(level))}
	/>
	{#if cuts && !cuts.detected}
		<p class="mt-2 text-xs text-base-content/60">Cut detection was off.</p>
	{/if}
	{#if confirmLevel}
		<div class="mt-3 rounded-field bg-base-200 p-3 text-xs" role="alert">
			<p>
				Replace the timeline from the {cuts?.from ? FORMATS[cuts.from] : "file"} with estimated cuts?
				Imported markers stay.
			</p>
			<div class="mt-2 flex justify-end gap-1">
				<button type="button" class="btn btn-ghost btn-xs" onclick={() => (confirmLevel = null)}>
					Cancel
				</button>
				<button
					type="button"
					class="btn btn-warning btn-xs"
					onclick={() => void choose(confirmLevel!)}
				>
					Replace
				</button>
			</div>
		</div>
	{/if}
	{#if error}
		<p class="mt-2 text-xs text-error" role="alert">{error}</p>
	{/if}
{/snippet}

<style>
	/* Above the button, right-aligned to it: the bar sits at the bottom of the video */
	.timeline-data-menu {
		position: fixed;
		inset: auto;
		bottom: anchor(top);
		right: anchor(right);
		margin-bottom: 0.25rem;
		position-try-fallbacks: flip-inline;
	}
</style>
