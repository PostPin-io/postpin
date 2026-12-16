<script lang="ts">
	import { moveTarget, type LaneMove, type LaneRow, type LaneView } from "../lanes";
	import HostLogo from "./HostLogo.svelte";
	import { hostInfo } from "./hosts";
	import PostPinLogo from "./PostPinLogo.svelte";

	// Where each marker is on both sides, as diamonds on two tracks: the program's and PostPin's.
	// A staged copy shows dashed where it will arrive, a staged deletion faded. A click on a diamond
	// finds its row (and the frame in the program). Always there, empty tracks without markers.
	// The program's playhead runs across both as a red line, when the program tells where it is.
	// The logos at the tracks' start show one side alone (a solo, like a track in a mixer); the other
	// track stays, empty and faded, and its logo brings both back.
	interface Props {
		rows: LaneRow[];
		hostName: string;
		/** the program's timeline start, the left end; else the first marker */
		startFrame: number | null;
		staged: ReadonlyMap<string, { move: LaneMove }>;
		highlight: string | null;
		/** the program's playhead, null when it's not known */
		playhead: number | null;
		view: LaneView;
		onView: (view: LaneView) => void;
		onPick: (row: LaneRow, frame: number) => void;
	}

	let { rows, hostName, startFrame, staged, highlight, playhead, view, onView, onPick }: Props =
		$props();

	const host = $derived(hostName ? hostInfo(hostName).displayName : "the program");
	const hidden = (side: "nle" | "pp") => view !== "both" && view !== side;

	const range = $derived.by(() => {
		const frames = rows.flatMap((r) => [r.nle?.frame, r.pp?.frame]).filter((f) => f !== undefined);
		const min = Math.min(startFrame ?? Infinity, ...frames);
		const max = Math.max(...frames);
		if (!Number.isFinite(min) || !Number.isFinite(max)) return null;
		// a little room on the right, so the last marker isn't cut off at the edge
		return { min, span: Math.max(max - min, 1) * 1.03 };
	});

	type Dot = { row: LaneRow; frame: number; color: string; arriving: boolean; leaving: boolean };

	function dots(side: "nle" | "pp"): Dot[] {
		const other = side === "nle" ? "pp" : "nle";
		return rows.flatMap((row): Dot[] => {
			const here = row[side];
			const move = staged.get(row.key)?.move;
			const changesHere = !!move && moveTarget(move) === side;
			const copy = changesHere && (move === "toPP" || move === "toNle");
			if (copy) {
				const from = row[other];
				return from
					? [{ row, frame: from.frame, color: from.color, arriving: true, leaving: false }]
					: [];
			}
			if (!here || here.state === "deleted") return [];
			return [{ row, frame: here.frame, color: here.color, arriving: false, leaving: changesHere }];
		});
	}

	const pct = (frame: number) => (range ? ((frame - range.min) / range.span) * 100 : 0);
	// Not drawn outside the markers' range: the range following the playhead would rescale the
	// tracks while it plays
	const playheadAt = $derived.by(() => {
		if (playhead === null || !range) return null;
		const at = pct(playhead);
		return at >= 0 && at <= 100 ? at : null;
	});
</script>

{#snippet track(side: "nle" | "pp")}
	<div
		class={[
			"relative col-start-2 h-4 rounded-sm bg-base-content/5",
			side === "nle" ? "row-start-1" : "row-start-2",
			hidden(side) && "opacity-40",
		]}
	>
		{#each hidden(side) ? [] : dots(side) as dot (dot.row.key)}
			<button
				type="button"
				class={[
					"absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rotate-45 cursor-pointer rounded-[1px] hover:scale-150",
					dot.arriving && "border border-dashed border-base-content bg-transparent!",
					dot.leaving && "opacity-25",
					highlight === dot.row.key && "ring-2 ring-primary",
				]}
				style:left="{pct(dot.frame)}%"
				style:background-color={dot.color}
				title={(side === "nle" ? dot.row.nle : dot.row.pp)?.name ??
					(side === "nle" ? dot.row.pp : dot.row.nle)?.name}
				aria-label="Find this marker"
				onclick={() => onPick(dot.row, dot.frame)}
			></button>
		{/each}
	</div>
{/snippet}

<!-- A track's logo: shows that side alone, or both again -->
{#snippet solo(side: "nle" | "pp", name: string)}
	{@const on = view === side}
	<button
		type="button"
		class={[
			"btn btn-ghost btn-xs btn-square col-start-1 size-5 min-h-5",
			side === "nle" ? "row-start-1" : "row-start-2",
			on && "btn-active",
			hidden(side) && "opacity-40 hover:opacity-100",
		]}
		aria-pressed={on}
		title={on ? "Show both sides" : `Show only the markers in ${name}`}
		aria-label={on ? "Show both sides" : `Show only the markers in ${name}`}
		onclick={() => onView(on ? "both" : side)}
	>
		{#if side === "pp"}
			<PostPinLogo class="h-3 w-3.5" />
		{:else if hostName}
			<HostLogo {hostName} class="size-3.5" />
		{/if}
	</button>
{/snippet}

<div
	class="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-1.5 gap-y-1 px-1"
	aria-label="Where the markers are"
	data-guide="sync-to-nle/mini-timeline"
>
	<!-- each in its cell, so the playhead can lie over both tracks -->
	{@render solo("nle", host)}
	{@render track("nle")}
	{@render solo("pp", "PostPin")}
	{@render track("pp")}
	{#if playheadAt !== null}
		<!-- over both tracks, under the pointer: the diamonds stay clickable -->
		<div class="pointer-events-none relative col-start-2 row-span-2 row-start-1 self-stretch">
			<div
				class="absolute -inset-y-0.5 w-px -translate-x-1/2 bg-error"
				style:left="{playheadAt}%"
				data-playhead
			></div>
		</div>
	{/if}
</div>
