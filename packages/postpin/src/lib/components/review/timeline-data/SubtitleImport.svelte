<script lang="ts">
	// Importing subtitles (SRT, WebVTT): as a subtitle track, shown over the video and switched on in
	// the player settings, or as markers, at the start of every subtitle or, if asked, from its in to
	// its out. A "[Category]" before the text (as the marker export writes it) picks the marker's
	// category, else it lands in the Subtitles category. The file is shown before it is imported: there are many
	// subtitles, and they can't be told apart from other markers later.
	import type { FrameRate } from "@postpin-io/shared/types/TimelineSnapshot";
	import { CutListError } from "@postpin-io/shared/logic/cut-list";
	import { formatTimecode } from "@postpin-io/shared/logic/timecode";
	import {
		parseSubtitleCues,
		parseSubtitles,
		type SubtitleCue,
	} from "@postpin-io/shared/logic/subtitles";
	import {
		SUBTITLES_ACCEPT,
		baseName,
		readCutListFile,
		readDroppedCutList,
		type CutListRead,
	} from "#lib/upload/cut-list-file.ts";
	import { importCutList } from "./cuts.remote.ts";
	import { importSubtitleTrack } from "./subtitles.remote.ts";
	import FileDropZone from "./FileDropZone.svelte";
	import SegmentedControl from "../SegmentedControl.svelte";
	import type { ImportResult } from "./TimelineDataImport.svelte";

	interface Props {
		exportId: string;
		/** The timeline's: markers need it for their frames */
		frameRate: FrameRate;
		/** Why no subtitle track can be added (it needs the upload right); unset when it can */
		trackUnavailable?: string;
		/** Why no markers can be added; unset when they can */
		markersUnavailable?: string;
		onchanged?: () => void | Promise<void>;
		/** Called with what the import did; the window shows that and nothing else */
		onimported: (result: ImportResult) => void;
	}
	let { exportId, frameRate, trackUnavailable, markersUnavailable, onchanged, onimported }: Props =
		$props();

	// A track, unless only markers may be added
	let picked = $state<"track" | "markers" | null>(null);
	const as = $derived(picked ?? (trackUnavailable ? "markers" : "track"));
	let ranges = $state(false);
	let importing = $state(false);
	let failure = $state<string | null>(null);
	let chosen = $state<{ name: string; text: string; cues: SubtitleCue[] } | null>(null);
	const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

	/** From the file's first to its last subtitle, in the file's own times */
	const span = $derived.by(() => {
		if (!chosen) return null;
		const at = (seconds: number) =>
			formatTimecode(
				Math.round((seconds * frameRate.fpsNumerator) / frameRate.fpsDenominator),
				frameRate,
			);
		return { from: at(chosen.cues[0]!.start), to: at(chosen.cues.at(-1)!.start) };
	});

	/** Takes a file read elsewhere, e.g. dropped on the menu */
	export function importFrom(read: CutListRead | null) {
		if (!read) return;
		if (!read.ok) return void (failure = read.error);
		if (!read.subtitles) return void (failure = `${read.name} is no SRT or WebVTT`);
		try {
			chosen = {
				name: read.name,
				text: read.subtitles.text,
				cues: parseSubtitleCues(read.subtitles.text),
			};
			failure = null;
		} catch (e) {
			failure = e instanceof CutListError ? e.message : "The subtitles could not be read";
		}
	}

	async function runImport() {
		if (!chosen || importing) return;
		importing = true;
		failure = null;
		try {
			if (as === "track") {
				const res = await importSubtitleTrack({
					exportId,
					name: baseName(chosen.name),
					cues: chosen.cues,
				});
				onimported({
					title: "Subtitles added",
					detail: `${plural(res.cues, "subtitle")}${res.skipped > 0 ? `, ${res.skipped} past the end left out` : ""}. Switch them on in the player settings.`,
				});
			} else {
				const list = parseSubtitles(chosen.text, frameRate, baseName(chosen.name), { ranges });
				const res = await importCutList({ exportId, cutList: list, replaceTracks: false });
				const skipped = list.markers.length - res.markers;
				await onchanged?.();
				onimported({
					title: "Markers imported",
					detail:
						skipped > 0
							? `${plural(res.markers, "new marker")}, ${skipped} already there or outside the video`
							: plural(res.markers, "marker"),
				});
			}
		} catch (e) {
			failure =
				e instanceof CutListError
					? e.message
					: ((e as { body?: { message?: string } })?.body?.message ?? "The import failed");
		} finally {
			importing = false;
		}
	}
</script>

<div class="flex flex-col gap-3 max-sm:hidden">
	<div>
		<p class="mb-1.5 text-xs font-semibold text-base-content/70">Import as</p>
		<SegmentedControl
			label="Import subtitles as"
			size="btn-sm"
			options={[
				{
					value: "track",
					label: "Subtitles",
					disabled: !!trackUnavailable,
					title: trackUnavailable,
				},
				{
					value: "markers",
					label: "Markers",
					disabled: !!markersUnavailable,
					title: markersUnavailable,
				},
			]}
			value={as}
			onselect={(value) => (picked = value)}
		/>
		{#if as === "markers"}
			<!-- The same kind of choice as above, not a checkbox: one look for the whole dialog -->
			<div class="my-3 border-t border-base-300"></div>
			<p class="mb-1.5 text-xs font-semibold text-base-content/70">Markers as</p>
			<SegmentedControl
				label="Markers as"
				size="btn-sm"
				options={[
					{ value: "points", label: "Points", title: "A marker at the start of every subtitle" },
					{ value: "ranges", label: "Ranges", title: "From the in to the out of every subtitle" },
				]}
				value={ranges ? "ranges" : "points"}
				onselect={(value) => (ranges = value === "ranges")}
			/>
		{/if}
	</div>

	{#if chosen && span}
		<div class="rounded-box border border-base-300 bg-base-200/50 p-3 text-xs" role="status">
			<p class="font-semibold">{chosen.name}</p>
			<p class="mt-1 text-base-content/60">
				{plural(chosen.cues.length, "subtitle")} from {span.from} to {span.to}
			</p>
			<div class="mt-3 flex justify-end gap-1">
				<button
					type="button"
					class="btn btn-ghost btn-xs"
					disabled={importing}
					onclick={() => (chosen = null)}
				>
					Choose another
				</button>
				<button
					type="button"
					class="btn btn-primary btn-xs"
					disabled={importing}
					onclick={runImport}
				>
					{#if importing}<span class="loading loading-xs loading-spinner"></span>{/if}
					{as === "track"
						? `Add ${plural(chosen.cues.length, "subtitle")}`
						: `Add ${plural(chosen.cues.length, "marker")}`}
				</button>
			</div>
		</div>
	{:else}
		<FileDropZone
			label="Drop an SRT or WebVTT here or click to choose one"
			accept={SUBTITLES_ACCEPT}
			busy={importing}
			onfile={async (file) => importFrom(await readCutListFile(file, frameRate))}
			ondropped={async (data) => importFrom(await readDroppedCutList(data, frameRate))}
		/>
	{/if}
	{#if failure}
		<p class="text-xs text-error" role="alert">{failure}</p>
	{/if}
</div>
