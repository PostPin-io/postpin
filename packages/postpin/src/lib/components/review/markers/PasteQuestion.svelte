<script lang="ts">
	import type {
		PasteFrameRateChoice,
		PasteOutsideChoice,
		PastePartialChoice,
	} from "@postpin-io/shared/logic/paste";
	import MarkerSketch, { type SketchItem } from "./MarkerSketch.svelte";

	// What pasting markers asks the user (pasteMarkers in markers.remote.ts): frame rates that differ
	// between the exports, markers after the end of the video, ranges running past it. Each answer
	// comes with a sketch of what happens to the markers, drawn like the timeline draws them.
	// Cancel pastes nothing.

	/** The markers' category color in the sketches */
	let { color }: { color: string } = $props();

	type Question =
		| { kind: "frameRate"; count: number; sourceFps: number; targetFps: number }
		| { kind: "outside"; count: number; outsideCount: number; cut: boolean }
		| { kind: "partial"; count: number; partialCount: number; cut: boolean };

	let dialog = $state<HTMLDialogElement>();
	let question = $state<Question | null>(null);
	let resolve: ((value: string | null) => void) | null = null;

	function ask(data: Question) {
		resolve?.(null);
		question = data;
		dialog?.showModal();
		return new Promise<string | null>((done) => (resolve = done));
	}

	export const askFrameRate = (data: Omit<Extract<Question, { kind: "frameRate" }>, "kind">) =>
		ask({ kind: "frameRate", ...data }) as Promise<PasteFrameRateChoice | null>;

	export const askOutside = (data: Omit<Extract<Question, { kind: "outside" }>, "kind">) =>
		ask({ kind: "outside", ...data }) as Promise<PasteOutsideChoice | null>;

	export const askPartial = (data: Omit<Extract<Question, { kind: "partial" }>, "kind">) =>
		ask({ kind: "partial", ...data }) as Promise<PastePartialChoice | null>;

	function answer(value: string | null) {
		const done = resolve;
		resolve = null;
		question = null;
		if (dialog?.open) dialog.close();
		done?.(value);
	}

	/** what: "markers", "ranges", or "range" for a single one */
	function leaveOutDetail(all: boolean, cut: boolean, what: string) {
		if (cut) {
			const stays = `The ${what} ${what.endsWith("s") ? "stay" : "stays"} where ${what.endsWith("s") ? "they were" : "it was"} and can be pasted somewhere else.`;
			return all ? stays : `Only the other markers are pasted. ${stays}`;
		}
		return all ? "Nothing is pasted." : "Only the other markers are pasted.";
	}

	const fps = (value: number) => `${Number(value.toFixed(3))} fps`;
	const markers = (count: number) => (count === 1 ? "1 marker" : `${count} markers`);

	// ─── Frame rates: the copied markers above, where they land below ───

	/** Two points and a range, as parts of the strip, before any spreading */
	const BASE = { points: [0.06, 0.3], range: [0.46, 0.66] };

	function frameRateSketch(sourceFps: number, targetFps: number, keepFrames: boolean) {
		// Enough time that the faster strip still shows its frames as ticks
		const seconds = Math.min(1, 40 / Math.max(sourceFps, targetFps));
		const ratio = keepFrames ? sourceFps / targetFps : 1;
		// Shrink the sketch so markers that spread out still end inside the strip
		const fit = Math.min(1, 0.94 / (BASE.range[1]! * Math.max(1, ratio)));
		const first = BASE.points[0]! * fit;
		const moved = (part: number) => first + (part - first) * ratio;
		const ticks = (rate: number) => {
			const count = Math.round(rate * seconds);
			return count <= 60 ? Array.from({ length: count + 1 }, (_, i) => i / count) : [];
		};
		const row = (rate: number, map: (part: number) => number) => {
			const points = BASE.points.map((p) => map(p * fit));
			const [from, to] = BASE.range.map((p) => map(p * fit)) as [number, number];
			const items: SketchItem[] = [
				...points.map((at) => ({ kind: "point" as const, at })),
				{ kind: "range", from, to },
			];
			return { ticks: ticks(rate), items, starts: [...points, from] };
		};
		return { source: row(sourceFps, (p) => p), target: row(targetFps, moved) };
	}

	function framesDetail(sourceFps: number, targetFps: number) {
		return sourceFps > targetFps
			? "They keep their frame distances, so in this video they end up further apart, and ranges get longer."
			: "They keep their frame distances, so in this video they end up closer together, and ranges get shorter.";
	}

	// ─── After the end: the video ends at END, a marker that fits stays at the start ───

	const END = 0.66;
	const FITS: SketchItem = { kind: "point", at: 0.08 };
</script>

{#snippet frameRateDrawing(sourceFps: number, targetFps: number, keepFrames: boolean)}
	{@const sketch = frameRateSketch(sourceFps, targetFps, keepFrames)}
	<div class="grid grid-cols-[auto_1fr] items-center gap-x-2">
		<span class="text-xs text-base-content/60">{fps(sourceFps)}</span>
		<MarkerSketch items={sketch.source.items} ticks={sketch.source.ticks} {color} />
		<span></span>
		<!-- Where each marker goes -->
		<svg viewBox="0 0 100 10" preserveAspectRatio="none" class="h-4 w-full" aria-hidden="true">
			{#each sketch.source.starts as from, i (i)}
				<line
					x1={from * 100}
					y1="0"
					x2={sketch.target.starts[i]! * 100}
					y2="10"
					class="stroke-base-content/40"
					stroke-dasharray="3 3"
					vector-effect="non-scaling-stroke"
				/>
			{/each}
		</svg>
		<span class="text-xs text-base-content/60">{fps(targetFps)}</span>
		<MarkerSketch items={sketch.target.items} ticks={sketch.target.ticks} {color} />
	</div>
{/snippet}

{#snippet outsideDrawing(choice: PasteOutsideChoice)}
	<div class="pt-4">
		{#if choice === "fit"}
			<MarkerSketch
				end={END}
				items={[FITS, { kind: "point", at: 0.86, ghost: true }, { kind: "point", at: END - 0.02 }]}
				arrow={{ from: 0.86, to: END }}
				{color}
			/>
		{:else}
			<MarkerSketch
				end={END}
				items={[FITS, { kind: "point", at: 0.86, ghost: true, crossed: true }]}
				{color}
			/>
		{/if}
	</div>
{/snippet}

{#snippet partialDrawing(choice: PastePartialChoice)}
	<div class="pt-4">
		{#if choice === "trim"}
			<MarkerSketch
				end={END}
				items={[
					FITS,
					{ kind: "range", from: 0.34, to: 0.92, ghost: true },
					{ kind: "range", from: 0.34, to: END },
				]}
				{color}
			/>
		{:else}
			<MarkerSketch
				end={END}
				items={[FITS, { kind: "range", from: 0.34, to: 0.92, ghost: true, crossed: true }]}
				{color}
			/>
		{/if}
	</div>
{/snippet}

{#snippet option(value: string, label: string, detail: string, primary: boolean)}
	<button
		type="button"
		class="flex flex-col gap-1 rounded-box border-2 p-3 text-left transition-colors {primary
			? 'border-primary/70 bg-primary/10 hover:border-primary'
			: 'border-base-300 hover:border-base-content/40'}"
		onclick={() => answer(value)}
	>
		{#if question?.kind === "frameRate"}
			{@render frameRateDrawing(question.sourceFps, question.targetFps, value === "keep")}
		{:else if question?.kind === "partial"}
			{@render partialDrawing(value as PastePartialChoice)}
		{:else}
			{@render outsideDrawing(value as PasteOutsideChoice)}
		{/if}
		<span class="mt-2 font-semibold">{label}</span>
		<span class="text-sm text-base-content/70">{detail}</span>
	</button>
{/snippet}

<dialog
	bind:this={dialog}
	class="modal"
	onclose={() => answer(null)}
	aria-labelledby="paste-question-title"
>
	<div class="modal-box max-w-xl">
		{#if question?.kind === "frameRate"}
			<h3 id="paste-question-title" class="text-lg font-bold">Different frame rates</h3>
			<p class="py-2">
				The copied {question.count === 1 ? "marker comes" : "markers come"} from a video at
				{fps(question.sourceFps)}, this one runs at {fps(question.targetFps)}. Where should
				{question.count === 1 ? "it" : "they"} go?
			</p>
			<div class="mt-2 grid gap-2 sm:grid-cols-2">
				{@render option(
					"convert",
					"Same moments",
					"They land at the same moments in the video as before.",
					true,
				)}
				{@render option(
					"keep",
					"Same frame numbers",
					framesDetail(question.sourceFps, question.targetFps),
					false,
				)}
			</div>
		{:else if question?.kind === "outside"}
			{@const all = question.outsideCount === question.count}
			<h3 id="paste-question-title" class="text-lg font-bold">
				{all ? "The markers don't fit" : "Some markers don't fit"}
			</h3>
			<p class="py-2">
				{#if all}
					{question.count === 1 ? "The marker" : `All ${question.count} markers`} would land after the
					end of this video.
				{:else}
					{question.outsideCount} of {markers(question.count)} would land after the end of this video.
				{/if}
			</p>
			<div class="mt-2 grid gap-2 sm:grid-cols-2">
				{@render option(
					"fit",
					"Put them at the end",
					"They go on the last frame. Ranges keep their length and end there.",
					true,
				)}
				{@render option(
					"skip",
					all ? "Don't paste" : "Leave them out",
					leaveOutDetail(all, question.cut, "markers"),
					false,
				)}
			</div>
		{:else if question?.kind === "partial"}
			{@const all = question.partialCount === question.count}
			{@const one = question.partialCount === 1}
			<h3 id="paste-question-title" class="text-lg font-bold">
				{one ? "A range runs past the end" : "Some ranges run past the end"}
			</h3>
			<p class="py-2">
				{#if all}
					{one ? "The range starts" : `All ${question.count} ranges start`} in this video, but
					{one ? "runs" : "run"} past its end.
				{:else}
					{question.partialCount} of the {markers(question.count)}
					{one ? "is a range that starts" : "are ranges that start"} in this video, but
					{one ? "runs" : "run"} past its end.
				{/if}
			</p>
			<div class="mt-2 grid gap-2 sm:grid-cols-2">
				{@render option(
					"trim",
					one ? "Cut it off at the end" : "Cut them off at the end",
					one
						? "The range keeps its start and ends on the last frame."
						: "The ranges keep their start and end on the last frame.",
					true,
				)}
				{@render option(
					"skip",
					all ? "Don't paste" : one ? "Leave it out" : "Leave them out",
					leaveOutDetail(all, question.cut, one ? "range" : "ranges"),
					false,
				)}
			</div>
		{/if}
		<div class="modal-action">
			<button type="button" class="btn btn-ghost" onclick={() => answer(null)}>Cancel</button>
		</div>
	</div>
</dialog>
