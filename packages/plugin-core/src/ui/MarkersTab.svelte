<script module lang="ts">
	import type { LaneView } from "../lanes";
	import { ALL_MARKERS, type SyncScope } from "../sync";

	/** The outcome of the last marker action (apply, undo, clear), shown on top of the tab */
	export interface MarkerNotice {
		message: string | null;
		warnings: string[];
		error: string | null;
		/** the backup taken before the action: its undo sits right under the message */
		markerSetId: string | null;
	}

	// The filter the user set last, while the plugin runs
	let lastScope: SyncScope = ALL_MARKERS;
	let lastDiffOnly = false;
	let lastFollow = true;
	let lastView: LaneView = "both";
</script>

<script lang="ts">
	import Archive from "@lucide/svelte/icons/archive";
	import ArrowLeft from "@lucide/svelte/icons/arrow-left";
	import ArrowLeftRight from "@lucide/svelte/icons/arrow-left-right";
	import ArrowRight from "@lucide/svelte/icons/arrow-right";
	import Circle from "@lucide/svelte/icons/circle";
	import Check from "@lucide/svelte/icons/check";
	import CircleCheckBig from "@lucide/svelte/icons/circle-check-big";
	import Ellipsis from "@lucide/svelte/icons/ellipsis";
	import Eraser from "@lucide/svelte/icons/eraser";
	import ExternalLink from "@lucide/svelte/icons/external-link";
	import HistoryIcon from "@lucide/svelte/icons/history";
	import Info from "@lucide/svelte/icons/info";
	import Locate from "@lucide/svelte/icons/locate";
	import LocateFixed from "@lucide/svelte/icons/locate-fixed";
	import MessageSquare from "@lucide/svelte/icons/message-square";
	import Pencil from "@lucide/svelte/icons/pencil";
	import Plus from "@lucide/svelte/icons/plus";
	import RefreshCw from "@lucide/svelte/icons/refresh-cw";
	import RotateCcw from "@lucide/svelte/icons/rotate-ccw";
	import Tags from "@lucide/svelte/icons/tags";
	import X from "@lucide/svelte/icons/x";
	import { formatTimecode } from "@postpin-io/shared/logic/timecode";
	import { tick, untrack, type ComponentProps, type Snippet } from "svelte";
	import { SvelteMap, SvelteSet } from "svelte/reactivity";
	import { errorMessage } from "../errors";
	import { isTimelineChanged } from "../openTimeline";
	import {
		bulkMoves,
		isDifferent,
		laneCategories,
		moveTarget,
		planLanes,
		rowMoves,
		type LaneMove,
		type LaneRow,
		type LaneSide,
		type LanesPlan,
		type LanesResult,
		type StagedMove,
	} from "../lanes";
	import { inScope, isFiltered, type SyncContext } from "../sync";
	import DestinationPicker from "./DestinationPicker.svelte";
	import HostLogo from "./HostLogo.svelte";
	import { hostInfo } from "./hosts";
	import MarkerHeads from "./MarkerHeads.svelte";
	import MiniTimeline from "./MiniTimeline.svelte";
	import PostPinLogo from "./PostPinLogo.svelte";

	// The markers of both sides as lanes: the program left, PostPin right, one row per marker at its
	// timecode (see lanes.ts). The arrows between the lanes stage a move; nothing changes until
	// Apply, and until then the target cell shows the result dashed. Apply writes both directions
	// in one action, with one backup, so the undo under its message takes it all back.
	// The mini timeline, the filter and the lane heads stay on top, the rows scroll below them.
	// One side alone ("solo", from the filter or the mini timeline's logos) is for reading: one
	// column of that side's markers with their notes, no arrows. Staged moves stay staged meanwhile.
	interface Props {
		// the tab shows: the lanes load when it opens
		active: boolean;
		hostName: string | null;
		// why the lanes can't load now (not connected, no timeline open, rendering), null when they can
		unavailable: string | null;
		// what the lanes load from; null while no export is chosen
		context: SyncContext | null;
		// changes with the export and the program's timeline: the lanes start over
		contextKey: string;
		// bumped after other marker actions (undo, clear, a new export): the lanes load again
		reloadToken: number;
		// another action runs
		busy: boolean;
		applying: boolean;
		// why there's no export to show, when there's none
		emptyText: string;
		target: {
			project: { id: string; name: string };
			timeline: { id: string; name: string };
			export: { id: string; name: string } | null;
		} | null;
		projects: ComponentProps<typeof DestinationPicker>["projects"];
		onSelect: (projectId: string, timelineId: string, exportId?: string) => void;
		onBeforeChoose: () => unknown;
		onCreateProject: (name: string, organizationId?: string) => Promise<string>;
		onCreateTimeline: (projectId: string, name: string) => Promise<string>;
		/** runs the apply like the other actions; null when it failed (the notice says why) */
		onApply: (staged: StagedMove[]) => Promise<LanesResult | null>;
		onUndo: (markerSetId: string) => void;
		onHistory?: () => void;
		onDetails: () => void;
		onClearMarkers: () => void;
		/** moves the program's playhead to the frame; missing when the program can't */
		onSeek?: (frame: number) => void;
		/** where the program's playhead is (null: no timeline); missing when the program can't tell */
		onReadPlayhead?: () => Promise<number | null>;
		/** opens a PostPin marker on the review page */
		onOpenMarker: (markerId: string) => void;
		/** closes a PostPin marker as done or opens it again; the lanes load again after */
		onResolve: (markerId: string, done: boolean) => Promise<void>;
		/** a load found another timeline open in the program than the one shown */
		onTimelineChanged: () => void;
		notice: MarkerNotice | null;
		onDismissNotice: () => void;
	}

	let {
		active,
		hostName,
		unavailable,
		context,
		contextKey,
		reloadToken,
		busy,
		applying,
		emptyText,
		target,
		projects,
		onSelect,
		onBeforeChoose,
		onCreateProject,
		onCreateTimeline,
		onApply,
		onUndo,
		onHistory,
		onDetails,
		onClearMarkers,
		onSeek,
		onReadPlayhead,
		onOpenMarker,
		onResolve,
		onTimelineChanged,
		notice,
		onDismissNotice,
	}: Props = $props();

	const host = $derived(hostName ? hostInfo(hostName).displayName : "the program");

	let lanes = $state<LanesPlan | null>(null);
	let loading = $state(false);
	let loadError = $state<string | null>(null);
	// what the lanes on screen were loaded for
	let loadedFor: string | null = null;
	// only the newest load counts
	let loadId = 0;
	// The staged moves by row key; at most one per row
	const staged = new SvelteMap<string, StagedMove>();
	// PostPin markers being ticked off or opened again
	const resolving = new SvelteSet<string>();
	// says why staged moves were dropped or an apply didn't run
	let stagedNote = $state<string | null>(null);
	let highlight = $state<string | null>(null);
	let confirmingUndo = $state(false);

	let scope = $state<SyncScope>(lastScope);
	let diffOnly = $state(lastDiffOnly);
	let view = $state<LaneView>(lastView);
	$effect(() => {
		lastScope = scope;
		lastDiffOnly = diffOnly;
		lastView = view;
	});
	// the side shown alone, null while both show
	const solo = $derived(view === "both" ? null : view);
	const sideName = (where: "nle" | "pp") => (where === "pp" ? "PostPin" : host);

	async function reload() {
		const ctx = context;
		if (!ctx || unavailable) return;
		const id = ++loadId;
		const key = contextKey;
		loading = true;
		try {
			const next = await planLanes(ctx);
			if (id !== loadId) return;
			show(next, key);
			loadError = null;
		} catch (err) {
			if (id !== loadId) return;
			// says so until the lanes load again: the switch below may have to wait for an action
			loadError = errorMessage(err);
			// the plugin switches to the open timeline, then the lanes start over with its destination
			if (isTimelineChanged(err)) onTimelineChanged();
		} finally {
			if (id === loadId) loading = false;
		}
	}

	// Shows fresh lanes; staged moves whose marker changed since are dropped
	function show(next: LanesPlan, key: string, changedNote?: string) {
		if (loadedFor !== key) staged.clear();
		loadedFor = key;
		lanes = next;
		const rows = new Map(next.rows.map((r) => [r.key, r]));
		let dropped = 0;
		for (const [rowKey, move] of staged) {
			const row = rows.get(rowKey);
			const still =
				row &&
				row.fingerprint === move.fingerprint &&
				rowMoves(row).some((o) => o.move === move.move);
			if (!still) {
				staged.delete(rowKey);
				dropped++;
			}
		}
		if (changedNote) stagedNote = changedNote;
		else if (dropped) {
			stagedNote = `${dropped === 1 ? "1 staged move was" : `${dropped} staged moves were`} dropped: those markers changed meanwhile.`;
		}
	}

	// Loads when the tab opens, the export or timeline changes, and after other marker actions
	$effect(() => {
		if (!active || unavailable || !context) return;
		void contextKey;
		void reloadToken;
		untrack(() => {
			if (loadedFor !== contextKey) {
				lanes = null;
				stagedNote = null;
				loadError = null;
			}
			void reload();
		});
	});

	// Back from the program, where markers may have changed: load again. The program isn't polled,
	// some block while they render and others are slow to read.
	function onWindowFocus() {
		if (active && !busy && !loading && context && !unavailable) void reload();
	}

	function toggle(row: LaneRow, move: LaneMove) {
		if (staged.get(row.key)?.move === move) staged.delete(row.key);
		else staged.set(row.key, { key: row.key, move, fingerprint: row.fingerprint });
		stagedNote = null;
		onDismissNotice();
	}

	function stageAll(kind: Parameters<typeof bulkMoves>[1]) {
		if (!lanes) return;
		for (const move of bulkMoves(lanes.rows, kind, scope)) staged.set(move.key, move);
		stagedNote = null;
		onDismissNotice();
		closeMenus();
	}

	async function apply() {
		const moves = [...staged.values()];
		stagedNote = null;
		confirmingUndo = false;
		const result = await onApply(moves);
		if (!result) return;
		if (result.status === "stale") {
			const n = result.changed.length;
			show(
				result.lanes,
				contextKey,
				`${n === 1 ? "1 marker" : `${n} markers`} changed since you staged ${n === 1 ? "it" : "them"}. Nothing was written: check the moves and apply again.`,
			);
			return;
		}
		staged.clear();
		await reload();
	}

	function undo(markerSetId: string) {
		if (!confirmingUndo) {
			confirmingUndo = true;
			return;
		}
		confirmingUndo = false;
		onUndo(markerSetId);
	}

	async function resolve(markerId: string, done: boolean) {
		resolving.add(markerId);
		try {
			await onResolve(markerId, done);
		} finally {
			resolving.delete(markerId);
		}
	}

	function closeMenus() {
		(document.activeElement as HTMLElement | null)?.blur();
	}

	// A marker clicked in the lanes or on the mini timeline: its row lights up, the program's
	// playhead goes there
	function find(row: LaneRow, frame: number, scroll: boolean) {
		highlight = row.key;
		seekedTo = frame;
		if (scroll) {
			document
				.querySelector(`[data-lane-row="${CSS.escape(row.key)}"]`)
				?.scrollIntoView({ block: "center", behavior: "smooth" });
		}
		onSeek?.(frame);
	}

	// Clicking a category while all are shown shows only it; clicking the last shown one shows all
	function toggleCategory(name: string) {
		const key = name.toLowerCase();
		const next = new Set(scope.categories ?? []);
		if (scope.categories === null) next.add(key);
		else if (!next.delete(key)) next.add(key);
		scope = { ...scope, categories: next.size ? next : null };
	}

	const rows = $derived(lanes?.rows ?? []);
	// The rows that can show: with one side alone, those with a marker there (not its shadow)
	const inView = $derived.by(() => {
		const only = solo;
		return only ? rows.filter((r) => r[only] && r[only].state !== "deleted") : rows;
	});
	// What the filter looks at: with one side alone only that side's marker, else both
	const rowSides = (row: LaneRow) => (solo && row[solo] ? [row[solo]] : row.sides);
	const visible = $derived(
		inView.filter(
			(r) =>
				(solo || !diffOnly || isDifferent(r) || staged.has(r.key)) && inScope(rowSides(r), scope),
		),
	);
	const differences = $derived(rows.filter(isDifferent).length);

	// The notes of the markers read alone: three lines, "More" shows them whole where they're longer
	const expanded = new SvelteSet<string>();
	const overflowing = new SvelteSet<string>();
	function clamped(node: HTMLElement, key: string) {
		const check = () => {
			if (node.scrollHeight > node.clientHeight + 1) overflowing.add(key);
			else if (!expanded.has(key)) overflowing.delete(key);
		};
		const observer = new ResizeObserver(check);
		observer.observe(node);
		return { destroy: () => observer.disconnect() };
	}

	// The program's playhead, asked for a few times a second while the lanes show: the programs
	// don't tell when it moves. Not while another action runs, some programs don't answer then.
	const PLAYHEAD_POLL_MS = 250;
	let playhead = $state<number | null>(null);
	$effect(() => {
		const read = onReadPlayhead;
		if (!read || !active || unavailable || !context) {
			playhead = null;
			return;
		}
		if (busy) return;
		let stopped = false;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const poll = async () => {
			// a hidden window has nothing to show it in
			if (document.visibilityState === "visible") {
				// a failed read (no timeline open, the program busy) hides it until one works again
				const frame = await read().catch(() => null);
				if (stopped) return;
				playhead = frame;
			}
			if (!stopped) timer = setTimeout(poll, PLAYHEAD_POLL_MS);
		};
		void poll();
		return () => {
			stopped = true;
			clearTimeout(timer);
		};
	});

	// The playhead as a line between the rows, above the first one at or after it (END: below the
	// last). The rows right at it are marked, like the marker under the playhead in the program.
	const END = "end of the rows";
	const playheadBefore = $derived.by(() => {
		const at = playhead;
		return at === null ? null : (visible.find((r) => r.frame >= at)?.key ?? END);
	});
	const atPlayhead = (row: LaneRow) =>
		playhead !== null &&
		(row.frame === playhead || row.nle?.frame === playhead || row.pp?.frame === playhead);

	// Following: the line stays in view as the playhead passes markers. Scrolling the rows by hand
	// stops it, the button turns it back on (and goes to the playhead).
	let follow = $state(lastFollow);
	$effect(() => {
		lastFollow = follow;
	});
	let scroller = $state<HTMLElement>();
	// the picker in PostPin's lane head, also opened from the empty list
	let exportPickerRef = $state<DestinationPicker>();
	// The picker sits in PostPin's lane head, which the program's side alone doesn't show: without an
	// export there's nothing to read there anyway, so both sides come back for it
	async function chooseExport() {
		if (solo === "nle") {
			view = "both";
			await tick();
		}
		exportPickerRef?.open();
	}
	// where the line was when it was last followed
	let followedTo: string | null = null;
	// the frame a click in the plugin moved the playhead to: the row is in view already, the
	// list shouldn't jump to center it
	let seekedTo: number | null = null;

	function revealPlayhead() {
		scroller
			?.querySelector("[data-playhead-line]")
			?.scrollIntoView({ block: "center", behavior: "smooth" });
	}

	$effect(() => {
		const key = playheadBefore;
		if (key === null || !follow) return;
		untrack(() => {
			if (key === followedTo) return;
			followedTo = key;
			const own = playhead === seekedTo;
			seekedTo = null;
			if (!own) revealPlayhead();
		});
	});

	function startFollowing() {
		follow = true;
		followedTo = playheadBefore;
		revealPlayhead();
	}

	const SCROLL_KEYS = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "]);
	function scrolledByHand(event: Event) {
		if (!onReadPlayhead) return;
		// keys only scroll with the focus on the scroll box (not on a button in it); a press on the box
		// itself is one on its scrollbar
		if (event instanceof KeyboardEvent && !SCROLL_KEYS.has(event.key)) return;
		if (
			(event instanceof KeyboardEvent || event instanceof PointerEvent) &&
			event.target !== scroller
		) {
			return;
		}
		follow = false;
	}
	const categories = $derived(
		laneCategories(solo ? inView.map((r) => ({ sides: rowSides(r) })) : rows),
	);
	// Up to this many categories show as chips; more go into a dropdown with a search, and only
	// the picked ones stay as chips, so many categories don't push the markers off the panel
	const CATEGORY_CHIPS_MAX = 8;
	const manyCategories = $derived(categories.length > CATEGORY_CHIPS_MAX);
	let categorySearch = $state("");
	let categoryInput = $state<HTMLInputElement>();
	// lower case and one Unicode form, so a typed "ö" finds an "ö" written as "o" plus umlaut
	const searchKey = (text: string) => text.normalize("NFC").toLowerCase();
	const foundCategories = $derived(
		categories.filter((c) =>
			searchKey(c.name || "No category").includes(searchKey(categorySearch.trim())),
		),
	);
	// Enter toggles the first visible result, then leaves the search ready for another category.
	function categoryKeydown(event: KeyboardEvent) {
		if (event.isComposing || event.key !== "Enter") return;
		event.preventDefault();
		const match = foundCategories[0];
		if (!match || !categorySearch.trim() || event.repeat) return;
		toggleCategory(match.name);
		categorySearch = "";
	}

	// The picked categories as chips, also those this export's markers don't have (the filter
	// stays while the plugin runs)
	const pickedCategories = $derived(
		[...(scope.categories ?? [])]
			.map((key) => categories.find((c) => c.name.toLowerCase() === key) ?? { name: key, rows: 0 })
			.toSorted((a, b) => a.name.localeCompare(b.name)),
	);
	const statusCount = (status: "open" | "resolved") =>
		inView.filter((r) => inScope(rowSides(r), { categories: scope.categories, status })).length;
	const filtered = $derived(isFiltered(scope));
	const bulk = $derived({
		send: lanes ? bulkMoves(lanes.rows, "send", scope).length : 0,
		get: lanes ? bulkMoves(lanes.rows, "get", scope).length : 0,
	});
	const toPostPin = $derived(
		[...staged.values()].filter((m) => moveTarget(m.move) === "pp").length,
	);
	const toNle = $derived(staged.size - toPostPin);
	const deleting = $derived(
		[...staged.values()].filter((m) => m.move === "delPP" || m.move === "delNle").length,
	);

	// What "Send all" / "Get all" leave out, in the filter and not staged yet: markers deleted on
	// one side since the last sync (to delete on the other), and ones the target deleted (to bring
	// back). Offered once something goes that way, right where it's applied, and right away when
	// the button has nothing to take (else they'd be one click per row).
	const leftOut = $derived.by(() => {
		const found = {
			send: { deletions: [] as LaneRow[], comebacks: [] as LaneRow[] },
			get: { deletions: [] as LaneRow[], comebacks: [] as LaneRow[] },
		};
		for (const row of rows) {
			if (staged.has(row.key) || !inScope(row.sides, scope)) continue;
			if (row.push && !row.push.bulk) {
				found.send[row.push.move === "delPP" ? "deletions" : "comebacks"].push(row);
			}
			if (row.pull && !row.pull.bulk) {
				found.get[row.pull.move === "delNle" ? "deletions" : "comebacks"].push(row);
			}
		}
		return found;
	});
	// "No" to the offer, until nothing is staged any more
	let declined = $state({ send: false, get: false });
	$effect(() => {
		if (staged.size === 0) declined = { send: false, get: false };
	});
	const offers = $derived(
		(["send", "get"] as const).filter((kind) => {
			const { deletions, comebacks } = leftOut[kind];
			const going = kind === "send" ? toPostPin : toNle;
			return (
				(going > 0 || (!solo && bulk[kind] === 0)) &&
				deletions.length + comebacks.length > 0 &&
				!declined[kind]
			);
		}),
	);

	// Stages what the offer names, leaving the rows the user staged alone
	function includeLeftOut(kind: "send" | "get") {
		const { deletions, comebacks } = leftOut[kind];
		for (const row of [...deletions, ...comebacks]) {
			const option = kind === "send" ? row.push : row.pull;
			if (option)
				staged.set(row.key, { key: row.key, move: option.move, fingerprint: row.fingerprint });
		}
		stagedNote = null;
	}

	function offerText(kind: "send" | "get") {
		const { deletions, comebacks } = leftOut[kind];
		const target = kind === "send" ? "PostPin" : host;
		const source = kind === "send" ? host : "PostPin";
		const markers = (n: number) => (n === 1 ? "1 marker" : `${n} markers`);
		const parts = [
			deletions.length &&
				`${markers(deletions.length)} deleted in ${source} ${deletions.length === 1 ? "is" : "are"} still in ${target}`,
			comebacks.length && `${markers(comebacks.length)} deleted in ${target} could come back`,
		].filter(Boolean);
		return `${parts.join(", ")}.`;
	}

	function timecode(frame: number) {
		return lanes?.frameRate ? formatTimecode(frame, lanes.frameRate) : String(frame);
	}

	const MOVES: Record<LaneMove, (host: string) => string> = {
		toPP: () => "Copy to PostPin",
		toNle: (h) => `Copy into ${h}`,
		delPP: (h) => `Gone from ${h}: delete it in PostPin too`,
		delNle: (h) => `Deleted in PostPin: delete it in ${h} too`,
		outNle: (h) => `Done in PostPin: take it out of ${h} (it stays in PostPin)`,
	};

	// The three columns of the lane heads and the rows: they line up, so the gutter has a fixed width
	const GRID = "grid grid-cols-[minmax(0,1fr)_2.75rem_minmax(0,1fr)] gap-x-1.5";
</script>

<svelte:window onfocus={onWindowFocus} />

<!-- No height of its own: it sits in the gap between two rows -->
{#snippet playheadLine()}
	<div class="relative col-span-full h-0" data-playhead-line aria-hidden="true">
		<div class="absolute inset-x-0 top-0 h-0.5 -translate-y-1/2 rounded-full bg-error"></div>
		<div class="absolute -left-1 top-0 size-2 -translate-y-1/2 rounded-full bg-error"></div>
	</div>
{/snippet}

{#snippet sideNote(side: LaneSide, where: "nle" | "pp")}
	{#if side.state === "changed"}
		<span class="flex min-w-0 items-center gap-1 text-warning">
			<Pencil class="size-3 shrink-0" />
			<span class="truncate">{side.changes.join(", ") || "changed"}</span>
		</span>
	{:else if side.state === "new"}
		<span class="truncate text-base-content/50">only in {where === "pp" ? "PostPin" : host}</span>
	{/if}
	{#if side.resolved}
		<span class="flex items-center gap-1 text-success">
			<CircleCheckBig class="size-3 shrink-0" /> done
		</span>
	{/if}
	{#if side.replies}
		<span class="flex items-center gap-0.5 text-base-content/60" title="Replies in PostPin">
			<MessageSquare class="size-3 shrink-0" />{side.replies}
		</span>
	{/if}
{/snippet}

{#snippet head(side: LaneSide, strike = false)}
	<span class="font-mono text-[0.7rem] text-base-content/60">{timecode(side.frame)}</span>
	<span class="flex min-w-0 items-center gap-1.5">
		<span class="size-2 shrink-0 rounded-full" style:background-color={side.color}></span>
		<span class={["truncate", strike && "line-through"]}>{side.name || "Untitled"}</span>
	</span>
{/snippet}

<!-- The part of a cell that finds the marker: a button when the program can move its playhead -->
{#snippet finder(row: LaneRow, frame: number, content: Snippet)}
	{#if onSeek}
		<button
			type="button"
			class="flex min-w-0 flex-1 cursor-pointer flex-col gap-0.5 text-left"
			title="Jump there in {host}"
			onclick={() => find(row, frame, false)}
		>
			{@render content()}
		</button>
	{:else}
		<div class="flex min-w-0 flex-1 flex-col gap-0.5">{@render content()}</div>
	{/if}
{/snippet}

<!-- A PostPin marker: open it in the browser, tick it off or open it again -->
{#snippet postpinActions(side: LaneSide)}
	{#if side.id}
		{@const id = side.id}
		<div class="flex shrink-0 flex-col items-center gap-0.5">
			<button
				type="button"
				class="btn btn-ghost btn-xs btn-square size-5 min-h-5"
				title="Open it in the browser"
				aria-label="Open it in the browser"
				onclick={() => onOpenMarker(id)}
			>
				<ExternalLink class="size-3" />
			</button>
			<button
				type="button"
				class={["btn btn-ghost btn-xs btn-square size-5 min-h-5", side.resolved && "text-success"]}
				title={side.resolved ? "Done in PostPin: open it again" : "Tick it off in PostPin"}
				aria-label={side.resolved ? "Open it again" : "Tick it off"}
				aria-pressed={side.resolved}
				disabled={resolving.has(id) || applying}
				onclick={() => resolve(id, !side.resolved)}
			>
				{#if resolving.has(id)}
					<span class="loading loading-spinner size-3"></span>
				{:else if side.resolved}
					<CircleCheckBig class="size-3" />
				{:else}
					<Circle class="size-3" />
				{/if}
			</button>
		</div>
	{/if}
{/snippet}

{#snippet cell(row: LaneRow, where: "nle" | "pp")}
	{@const side = row[where]}
	{@const from = row[where === "nle" ? "pp" : "nle"]}
	{@const move = staged.get(row.key)?.move}
	{@const changesHere = !!move && moveTarget(move) === where}
	{@const base = "flex min-w-0 gap-1 rounded px-1.5 py-1 text-xs"}
	{#if changesHere && (move === "toPP" || move === "toNle") && from}
		<!-- what this side gets with Apply -->
		<div class={[base, "border border-dashed border-primary bg-primary/5"]} title="After Apply">
			{#snippet incoming()}
				{@render head(from)}
				<span class="flex items-center gap-1 text-primary">
					{#if !side}
						<Plus class="size-3" strokeWidth={3} /> will be added
					{:else if side.state === "deleted"}
						<RotateCcw class="size-3" /> comes back
					{:else}
						<Pencil class="size-3" /> will be updated
					{/if}
				</span>
			{/snippet}
			{@render finder(row, from.frame, incoming)}
		</div>
	{:else if !side}
		<div aria-hidden="true"></div>
	{:else if changesHere}
		<div class={[base, "bg-error/10"]}>
			{#snippet leaving()}
				{@render head(side, true)}
				<span class="flex items-center gap-1 text-error">
					{#if move === "outNle"}
						<Archive class="size-3" /> taken out, stays in PostPin
					{:else}
						<X class="size-3" strokeWidth={3} /> will be deleted
					{/if}
				</span>
			{/snippet}
			{@render finder(row, side.frame, leaving)}
		</div>
	{:else if side.state === "deleted"}
		<div
			class={[base, "border border-dashed border-base-content/25 opacity-60"]}
			title="Deleted in {where === 'pp' ? 'PostPin' : host} since the last sync"
		>
			{#snippet shadow()}
				{@render head(side, true)}
				<span class="text-base-content/60">deleted here</span>
			{/snippet}
			{@render finder(row, side.frame, shadow)}
		</div>
	{:else}
		<div
			class={[
				base,
				side.state === "changed"
					? "bg-warning/10"
					: side.state === "new"
						? "bg-success/10"
						: "bg-base-content/5",
				side.state === "done" && "opacity-75",
			]}
			title={side.changes.length ? side.changes.join("\n") : undefined}
		>
			{#snippet present()}
				{@render head(side)}
				{#if side.description}
					<span class="truncate text-base-content/70">{side.description}</span>
				{/if}
				<span class="flex min-w-0 flex-wrap items-center gap-x-2">
					{@render sideNote(side, where)}
				</span>
			{/snippet}
			{@render finder(row, side.frame, present)}
			{#if where === "pp"}{@render postpinActions(side)}{/if}
		</div>
	{/if}
{/snippet}

<!-- A marker of the side shown alone, to read: its note too, three lines until "More" -->
{#snippet reading(row: LaneRow, side: LaneSide, where: "nle" | "pp")}
	{@const open = expanded.has(row.key)}
	<div
		class={[
			"flex min-w-0 gap-1 rounded bg-base-content/5 px-2 py-1.5 text-sm",
			side.state === "done" && "opacity-75",
		]}
	>
		<div class="flex min-w-0 flex-1 flex-col gap-0.5">
			{#snippet content()}
				<span class="flex min-w-0 items-baseline gap-2 text-xs">
					<span class="font-mono text-[0.7rem] text-base-content/60">{timecode(side.frame)}</span>
					{#if side.categoryName}
						<span class="truncate text-base-content/50">{side.categoryName}</span>
					{/if}
				</span>
				<span class="flex min-w-0 items-center gap-1.5">
					<span class="size-2 shrink-0 rounded-full" style:background-color={side.color}></span>
					<span class="font-medium break-words">{side.name || "Untitled"}</span>
				</span>
				{#if side.description}
					<span
						class={[
							"whitespace-pre-line break-words text-base-content/80",
							!open && "line-clamp-3",
						]}
						use:clamped={row.key}
					>
						{side.description}
					</span>
				{/if}
			{/snippet}
			{@render finder(row, side.frame, content)}
			{#if overflowing.has(row.key)}
				<button
					type="button"
					class="btn btn-link btn-xs h-auto min-h-0 self-start p-0 text-base-content/60"
					aria-expanded={open}
					onclick={() => (open ? expanded.delete(row.key) : expanded.add(row.key))}
				>
					{open ? "Less" : "More"}
				</button>
			{/if}
			<span class="flex min-w-0 flex-wrap items-center gap-x-2 text-xs empty:hidden"
				>{@render sideNote(side, where)}</span
			>
		</div>
		{#if where === "pp"}{@render postpinActions(side)}{/if}
	</div>
{/snippet}

<!-- A popover keeps the menu outside the scrollable marker list, even in a short panel. -->
{#snippet programHeading()}
	<div class="flex min-w-0 items-center gap-1.5 text-sm font-semibold">
		{#if hostName}<HostLogo {hostName} class="size-4 shrink-0" />{/if}
		<span class="truncate">{host}</span>
		<button
			type="button"
			class="btn btn-ghost btn-xs btn-square shrink-0"
			title="Timeline and marker actions in {host}"
			aria-label="Timeline and marker actions in {host}"
			popovertarget="program-actions"
		>
			<Ellipsis size={16} />
		</button>
	</div>
	<div id="program-actions" popover="auto" class="rounded-box bg-base-200 text-base-content shadow">
		<ul class="menu w-64 max-w-[calc(100vw-2rem)] p-2">
			<li>
				<button type="button" onclick={onDetails}>
					<Info size={14} /> Timeline details…
				</button>
			</li>
			<li>
				<button type="button" disabled={!onHistory} onclick={onHistory}>
					<HistoryIcon size={14} /> History…
				</button>
			</li>
			<li class="mt-1 border-t border-base-content/10 pt-1">
				<button type="button" class="text-error" disabled={busy} onclick={onClearMarkers}>
					<Eraser size={14} /> Clear all timeline markers…
				</button>
			</li>
		</ul>
	</div>
{/snippet}

<!-- The export picker in PostPin's lane head: the export whose markers show -->
{#snippet exportPicker()}
	<div class="min-w-0" data-guide="sync-to-nle/exchange-with">
		<DestinationPicker
			bind:this={exportPickerRef}
			mode="export"
			ghost
			label={target?.export?.name}
			placeholder="Choose an export"
			highlight={!target?.export}
			disabled={applying}
			browserUrl={target?.export
				? `/projects/${target.project.id}/timelines/${target.timeline.id}/exports/${target.export.id}`
				: undefined}
			{projects}
			selectedProjectId={target?.project.id}
			selectedTimelineId={target?.timeline.id}
			selectedExportId={target?.export?.id}
			{onSelect}
			{onBeforeChoose}
			{onCreateProject}
			{onCreateTimeline}
		>
			{#snippet icon()}<PostPinLogo class="size-4 shrink-0" />{/snippet}
		</DestinationPicker>
	</div>
{/snippet}

<!-- Send all / Get all: the new and changed markers of one side. What they leave out (the
     deletions, "Match") is offered above the Apply bar once something goes that way, or right
     away when they have nothing to take. -->
{#snippet bulkButton(kind: "send" | "get")}
	{@const send = kind === "send"}
	{@const source = send ? host : "PostPin"}
	<button
		type="button"
		class="btn btn-sm self-start"
		data-guide={send ? "sync-to-nle/send-all" : "sync-to-nle/get-all"}
		title={(send ? bulk.send : bulk.get)
			? `Stages every marker that's new or changed in ${source}`
			: `No marker is new or changed in ${source}${offers.includes(kind) ? ": deleted ones are offered below" : ""}`}
		disabled={!(send ? bulk.send : bulk.get) || applying}
		onclick={() => stageAll(kind)}
	>
		{#if send}Send all <ArrowRight class="size-3.5" />{:else}<ArrowLeft class="size-3.5" /> Get all{/if}
	</button>
{/snippet}

{#snippet arrow(row: LaneRow, option: { move: LaneMove })}
	{@const on = staged.get(row.key)?.move === option.move}
	<button
		type="button"
		class={[
			"btn btn-xs h-6 min-h-6 gap-0 px-1",
			on ? "btn-primary" : "btn-ghost border-base-content/20",
		]}
		aria-pressed={on}
		title="{MOVES[option.move](host)}{on ? ' (click again to leave it)' : ''}"
		disabled={applying}
		onclick={() => toggle(row, option.move)}
	>
		{#if option.move === "toPP"}
			<ArrowRight class="size-3.5" />
		{:else if option.move === "delPP"}
			<ArrowRight class="size-3.5" /><X class="size-3 text-error" strokeWidth={3} />
		{:else if option.move === "toNle"}
			<ArrowLeft class="size-3.5" />
		{:else if option.move === "delNle"}
			<X class="size-3 text-error" strokeWidth={3} /><ArrowLeft class="size-3.5" />
		{:else}
			<Archive class="size-3" /><ArrowLeft class="size-3.5" />
		{/if}
	</button>
{/snippet}

{#snippet gutter(row: LaneRow)}
	<div
		class="flex flex-col items-center justify-center gap-0.5"
		title={row.conflict ? "Changed on both sides: pick the side that wins" : undefined}
	>
		{#if row.pull}{@render arrow(row, row.pull)}{/if}
		{#if row.push}{@render arrow(row, row.push)}{/if}
		{#if !row.pull && !row.push && row.nle && row.pp}
			<span class="text-base-content/40" title="The same on both sides">=</span>
		{/if}
	</div>
{/snippet}

<div class="flex min-h-0 flex-1 flex-col">
	{#if unavailable}
		<p class="p-4 text-sm text-base-content/60">{unavailable}</p>
	{:else}
		<!-- On top, always in view: what happened, where the markers are, the filter -->
		<div class="flex shrink-0 flex-col gap-2 pt-3">
			<div class="flex flex-col gap-2 px-4">
				{#if notice?.error}
					<div role="alert" class="alert alert-error py-2 text-sm"><span>{notice.error}</span></div>
				{/if}
				{#if notice?.message}
					<div role="status" class="alert alert-soft alert-success items-start py-2 text-sm">
						<MarkerHeads class="mt-0.5 text-sm" />
						<div class="flex min-w-0 flex-col gap-1">
							<span>{notice.message}</span>
							{#if notice.markerSetId}
								<button
									type="button"
									class={["btn btn-xs self-start", confirmingUndo && "btn-warning"]}
									title="Brings back the markers on both sides as they were before"
									disabled={busy}
									onclick={() => undo(notice.markerSetId!)}
								>
									<RotateCcw size={12} />
									{confirmingUndo ? "Really undo?" : "Undo"}
								</button>
							{/if}
						</div>
						<button
							type="button"
							class="btn btn-ghost btn-xs btn-square"
							aria-label="Dismiss"
							onclick={onDismissNotice}
						>
							<X size={14} />
						</button>
					</div>
				{/if}
				{#if notice?.warnings.length}
					<div role="alert" class="alert alert-warning py-2 text-sm">
						<span class="whitespace-pre-line">{notice.warnings.join("\n")}</span>
					</div>
				{/if}
				{#if stagedNote}
					<div role="status" class="alert alert-soft alert-info items-start py-2 text-sm">
						<Info class="size-4 shrink-0" />
						<span class="min-w-0 flex-1">{stagedNote}</span>
						<button
							type="button"
							class="btn btn-ghost btn-xs btn-square"
							aria-label="Dismiss"
							onclick={() => (stagedNote = null)}
						>
							<X size={14} />
						</button>
					</div>
				{/if}
				{#if loadError}
					<div role="alert" class="alert alert-error py-2 text-sm">
						<span class="min-w-0 flex-1">{loadError}</span>
						<button type="button" class="btn btn-xs" onclick={reload}>Try again</button>
					</div>
				{/if}

				<!-- The playhead runs over the mini timeline; following it sits right beside -->
				<div class="flex items-center gap-2">
					<div class="min-w-0 flex-1">
						<MiniTimeline
							{rows}
							hostName={hostName ?? ""}
							startFrame={lanes?.startFrame ?? null}
							{staged}
							{highlight}
							{playhead}
							{view}
							onView={(next) => (view = next)}
							onPick={(row, frame) => find(row, frame, true)}
						/>
					</div>
					{#if onReadPlayhead}
						<button
							type="button"
							class={["btn btn-sm gap-1.5", follow ? "btn-active" : "btn-ghost"]}
							aria-pressed={follow}
							title={follow
								? `Following the playhead in ${host}. Scroll the markers to stop.`
								: `Follow the playhead in ${host}`}
							aria-label="Follow the playhead"
							disabled={playhead === null}
							onclick={() => (follow ? (follow = false) : startFollowing())}
						>
							{#if follow}
								<LocateFixed size={14} class="text-error" />
							{:else}
								<Locate size={14} />
							{/if}
							{#if playhead !== null}
								<!-- where it is, where there's room -->
								<span class="hidden font-mono text-xs font-normal @lg:inline">
									{timecode(playhead)}
								</span>
							{/if}
						</button>
					{/if}
					<!-- Reading the program again sits with the program's playhead, not with the filter -->
					<button
						type="button"
						class="btn btn-sm btn-ghost btn-square"
						title="Read the markers of {host} and PostPin again"
						aria-label="Reload"
						disabled={loading || busy || !context}
						onclick={reload}
					>
						<RefreshCw size={14} class={[loading && "animate-spin"]} />
					</button>
				</div>

				<!-- The filter: which rows show, and what Send all and Get all take -->
				<!-- One row of segments; words and counts give way as the panel narrows, the titles keep them -->
				<div class="flex flex-wrap items-center gap-2" data-guide="sync-to-nle/filter">
					<!-- Both sides to sync them, or one alone to read it -->
					<div
						class="tabs tabs-box tabs-xs flex-nowrap"
						role="group"
						aria-label="Sides"
						data-guide="sync-to-nle/sides"
					>
						<button
							type="button"
							class={["tab", view === "both" && "tab-active"]}
							aria-pressed={view === "both"}
							title="Both sides, to move markers across"
							aria-label="Both"
							onclick={() => (view = "both")}
						>
							<ArrowLeftRight size={14} />
						</button>
						{#each ["nle", "pp"] as const as where (where)}
							<button
								type="button"
								class={["tab", view === where && "tab-active"]}
								aria-pressed={view === where}
								title="Only the markers in {sideName(where)}, to read them"
								aria-label="Only {sideName(where)}"
								onclick={() => (view = where)}
							>
								{#if where === "pp"}
									<PostPinLogo class="h-3 w-3.5 shrink-0" />
								{:else if hostName}
									<HostLogo {hostName} class="size-3.5 shrink-0" />
								{:else}
									{sideName(where)}
								{/if}
							</button>
						{/each}
					</div>
					{#if !solo}
						<div class="tabs tabs-box tabs-xs flex-nowrap" role="group" aria-label="Rows">
							<button
								type="button"
								class={["tab gap-1", !diffOnly && "tab-active"]}
								aria-pressed={!diffOnly}
								title="All markers"
								onclick={() => (diffOnly = false)}
							>
								All <span class="hidden opacity-60 @md:inline">{rows.length}</span>
							</button>
							<button
								type="button"
								class={["tab gap-1", diffOnly && "tab-active"]}
								aria-pressed={diffOnly}
								title="Only the markers that differ between the two sides"
								onclick={() => (diffOnly = true)}
							>
								<span class="@lg:hidden">Diff</span>
								<span class="hidden @lg:inline">Differences</span>
								<span class="opacity-60">{differences}</span>
							</button>
						</div>
					{/if}
					<div class="tabs tabs-box tabs-xs flex-nowrap" role="group" aria-label="Status">
						<button
							type="button"
							class={["tab", scope.status === null && "tab-active"]}
							aria-pressed={scope.status === null}
							title="Open and done markers"
							onclick={() => (scope = { ...scope, status: null })}
						>
							Any
						</button>
						<button
							type="button"
							class={["tab gap-1", scope.status === "open" && "tab-active"]}
							aria-pressed={scope.status === "open"}
							title="Markers still open ({statusCount('open')})"
							onclick={() => (scope = { ...scope, status: "open" })}
						>
							<Circle class="size-3 text-base-content/60" />
							<span class="sr-only">Open</span>
							<span class="hidden opacity-60 @md:inline">{statusCount("open")}</span>
						</button>
						<button
							type="button"
							class={["tab gap-1", scope.status === "resolved" && "tab-active"]}
							aria-pressed={scope.status === "resolved"}
							title="Markers closed as done, #Done in the program ({statusCount('resolved')})"
							onclick={() => (scope = { ...scope, status: "resolved" })}
						>
							<CircleCheckBig class="size-3 text-success" />
							<span class="sr-only">Done</span>
							<span class="hidden opacity-60 @md:inline">{statusCount("resolved")}</span>
						</button>
					</div>
					{#if manyCategories}
						<!-- Stays open while the focus is inside, so several can be picked in a row. Kept at
						     the right edge even when it wraps onto a line of its own, so the menu, opening
						     leftwards from it, stays inside the panel -->
						<div class="dropdown dropdown-end ml-auto">
							<div
								tabindex="0"
								role="button"
								class={["btn btn-sm gap-1.5", scope.categories ? "btn-active" : "btn-ghost"]}
								title="Filter by category"
								aria-label="Filter by category"
								onkeydown={(event) => {
									if (event.key === "Enter" || event.key === " ") {
										event.preventDefault();
										categoryInput?.focus();
									}
								}}
							>
								<Tags size={14} />
								<span class="hidden @lg:inline">Categories</span>
								{#if scope.categories}
									<span class="badge badge-xs badge-primary">{scope.categories.size}</span>
								{/if}
							</div>
							<ul
								tabindex="-1"
								class="dropdown-content menu z-30 max-h-80 w-64 max-w-[calc(100vw-2rem)] flex-nowrap overflow-y-auto rounded-box bg-base-200 p-2 text-sm shadow"
							>
								<li class="menu-title p-0 pb-1">
									<input
										type="search"
										class="input input-xs w-full"
										placeholder="Search categories"
										aria-label="Search categories"
										bind:this={categoryInput}
										bind:value={categorySearch}
										onkeydown={categoryKeydown}
									/>
								</li>
								<li>
									<button
										type="button"
										class="justify-between"
										aria-pressed={scope.categories === null}
										onclick={() => (scope = { ...scope, categories: null })}
									>
										All categories
										{#if scope.categories === null}<Check size={14} />{/if}
									</button>
								</li>
								{#each foundCategories as category, index (category.name.toLowerCase())}
									{@const color = lanes?.categoryColors[category.name.toLowerCase()]}
									{@const on = scope.categories?.has(category.name.toLowerCase()) ?? false}
									<li>
										<button
											type="button"
											class={[
												"justify-between gap-2",
												index === 0 && categorySearch.trim() && "bg-base-content/10",
											]}
											aria-pressed={on}
											title={color ? undefined : "New category, created by the sync"}
											onclick={() => toggleCategory(category.name)}
										>
											<span class="flex min-w-0 items-center gap-1.5">
												<span
													class={[
														"size-2 shrink-0 rounded-full",
														!color && "border border-base-content/50",
													]}
													style:background-color={color}
												></span>
												<span class="truncate">{category.name || "No category"}</span>
											</span>
											<span class="flex shrink-0 items-center gap-1.5">
												<span class="text-base-content/50">{category.rows}</span>
												<Check size={14} class={[!on && "invisible"]} />
											</span>
										</button>
									</li>
								{:else}
									<li class="menu-disabled"><span>No matching category</span></li>
								{/each}
							</ul>
						</div>
					{/if}
				</div>
				{#if manyCategories}
					<!-- Only what's picked in the dropdown, each removable -->
					{#if filtered}
						<div class="flex flex-wrap items-center gap-1" role="group" aria-label="Categories">
							{#each pickedCategories as category (category.name.toLowerCase())}
								{@const color = lanes?.categoryColors[category.name.toLowerCase()]}
								<button
									type="button"
									class="btn btn-xs btn-active gap-1 font-normal"
									title="Remove filter: {category.name || 'No category'}"
									aria-label="Remove filter {category.name || 'No category'}"
									onclick={() => toggleCategory(category.name)}
								>
									<span
										class={[
											"size-2 shrink-0 rounded-full",
											!color && "border border-base-content/50",
										]}
										style:background-color={color}
									></span>
									{category.name || "No category"}
									<X size={12} class="text-base-content/50" />
								</button>
							{/each}
							<button
								type="button"
								class="btn btn-link btn-xs px-1"
								onclick={() => (scope = ALL_MARKERS)}
							>
								Reset filter
							</button>
						</div>
					{/if}
				{:else if categories.length > 1 || scope.categories}
					<div class="flex flex-wrap items-center gap-1" role="group" aria-label="Categories">
						<button
							type="button"
							class={["btn btn-xs", scope.categories === null ? "btn-active" : "btn-ghost"]}
							aria-pressed={scope.categories === null}
							onclick={() => (scope = { ...scope, categories: null })}
						>
							All categories
						</button>
						{#each categories as category (category.name.toLowerCase())}
							{@const color = lanes?.categoryColors[category.name.toLowerCase()]}
							{@const on = scope.categories?.has(category.name.toLowerCase()) ?? false}
							<button
								type="button"
								class={["btn btn-xs gap-1 font-normal", on ? "btn-active" : "btn-ghost"]}
								aria-pressed={on}
								title={color ? undefined : "New category, created by the sync"}
								onclick={() => toggleCategory(category.name)}
							>
								<span
									class={[
										"size-2 shrink-0 rounded-full",
										!color && "border border-base-content/50",
									]}
									style:background-color={color}
								></span>
								{category.name || "No category"}
								<span class="text-base-content/50">{category.rows}</span>
							</button>
						{/each}
						{#if filtered}
							<button
								type="button"
								class="btn btn-link btn-xs px-1"
								onclick={() => (scope = ALL_MARKERS)}
							>
								Reset filter
							</button>
						{/if}
					</div>
				{/if}
			</div>
		</div>

		<!-- The rows: only they scroll. The handlers only notice scrolling by hand (see scrolledByHand) -->
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div
			class="min-h-0 flex-1 scroll-pt-24 overflow-y-auto px-4 pb-2"
			bind:this={scroller}
			onwheel={scrolledByHand}
			ontouchmove={scrolledByHand}
			onkeydown={scrolledByHand}
			onpointerdown={scrolledByHand}
		>
			<!-- The lane heads, on top while the rows scroll under them: in the same scroll box as the
			     rows, so their columns line up beside a scrollbar too. One step wider than the rows
			     (padding keeps the columns in place), so a highlighted row's ring, which sits outside
			     the row, doesn't peek out at its sides -->
			{#if solo}
				<!-- One side alone: its head only, no bulk moves -->
				<div
					class="sticky top-0 z-10 -mx-1 mb-2 border-b border-base-content/10 bg-base-100 px-1 py-2"
				>
					{#if solo === "pp"}
						{@render exportPicker()}
					{:else}
						{@render programHeading()}
					{/if}
				</div>
			{:else}
				<div
					class={[
						GRID,
						"sticky top-0 z-10 -mx-1 mb-2 items-end border-b border-base-content/10 bg-base-100 px-1 py-2",
					]}
				>
					<div class="flex min-w-0 flex-col gap-1">
						{@render programHeading()}
						{@render bulkButton("send")}
					</div>
					<div aria-hidden="true"></div>
					<div class="flex min-w-0 flex-col gap-1">
						{@render exportPicker()}
						{@render bulkButton("get")}
					</div>
				</div>
			{/if}
			<div class={[solo ? "grid grid-cols-1" : GRID, "auto-rows-min gap-y-1"]}>
				{#if !context}
					<div class="col-span-full flex flex-col items-center gap-3 py-6">
						<p class="text-center text-sm text-base-content/60">{emptyText}</p>
						<!-- The way in while nothing is chosen: the head's picker alone is easy to miss -->
						{#if !target?.export}
							<button
								type="button"
								class="btn btn-primary btn-sm"
								disabled={applying}
								onclick={chooseExport}
							>
								Choose an export
							</button>
						{/if}
					</div>
				{:else if !lanes}
					<!-- a failed first load says so above, with its Try again -->
					{#if loading || !loadError}
						<div class="col-span-full flex justify-center py-8">
							<span class="loading loading-spinner"></span>
						</div>
					{/if}
				{:else if rows.length === 0}
					<p class="col-span-full py-6 text-center text-sm text-base-content/60">
						No markers yet, neither in {host} nor in this export.
					</p>
				{:else if solo && inView.length === 0}
					<p class="col-span-full py-6 text-center text-sm text-base-content/60">
						{solo === "pp" ? "No markers in this export yet." : `No markers in ${host} yet.`}
					</p>
				{:else if visible.length === 0}
					<p class="col-span-full py-6 text-center text-sm text-base-content/60">
						{!solo && diffOnly && !filtered
							? "Both sides are the same."
							: "No markers in this filter."}
						{#if filtered}
							<button
								type="button"
								class="btn btn-link btn-xs"
								onclick={() => (scope = ALL_MARKERS)}
							>
								Show all
							</button>
						{/if}
					</p>
				{:else}
					{#each visible as row (row.key)}
						{#if playheadBefore === row.key}{@render playheadLine()}{/if}
						<div
							class={[
								"col-span-full rounded transition-shadow",
								!solo && "grid grid-cols-subgrid",
								highlight === row.key
									? "ring-2 ring-primary/60"
									: atPlayhead(row) && "ring-1 ring-error/60",
								loading && "opacity-70",
							]}
							data-lane-row={row.key}
						>
							{#if solo}
								{@render reading(row, row[solo]!, solo)}
							{:else}
								{@render cell(row, "nle")}
								{@render gutter(row)}
								{@render cell(row, "pp")}
							{/if}
						</div>
					{/each}
					{#if playheadBefore === END}{@render playheadLine()}{/if}
				{/if}
				{#each lanes?.notes ?? [] as note, i (i)}
					<p class="col-span-full pt-2 text-xs text-base-content/60">{note}</p>
				{/each}
			</div>
		</div>

		<div
			class="flex shrink-0 flex-col items-center gap-1 border-t border-base-content/10 bg-base-100 px-4 py-3"
			data-guide="sync-to-nle/apply"
		>
			<!-- What "Send all" / "Get all" left out: the deletions, offered where it's applied -->
			{#each offers as kind (kind)}
				{@const { deletions, comebacks } = leftOut[kind]}
				<div
					role="status"
					class="alert alert-soft alert-info w-full items-center gap-2 px-3 py-2 text-xs"
					data-guide="sync-to-nle/{kind}-deletions"
				>
					<span class="min-w-0 flex-1">
						{offerText(kind)}
						{kind === "send" ? "Include them in PostPin?" : `Include them in ${host}?`}
					</span>
					<button
						type="button"
						class="btn btn-xs btn-outline btn-warning shrink-0 whitespace-nowrap"
						title="Stages these too, the markers you staged stay as they are"
						disabled={applying}
						onclick={() => includeLeftOut(kind)}
					>
						<Plus class="size-3" /> Include {deletions.length + comebacks.length}
					</button>
					<button
						type="button"
						class="btn btn-ghost btn-xs btn-square"
						aria-label="No, leave them"
						title="No, leave them"
						onclick={() => (declined = { ...declined, [kind]: true })}
					>
						<X size={12} />
					</button>
				</div>
			{/each}
			{#if staged.size}
				<div class="flex w-full flex-wrap items-center gap-2">
					<span class="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 text-sm">
						<MarkerHeads class="text-sm" />
						{#if toPostPin}<strong>{toPostPin} → PostPin</strong>{/if}
						{#if toNle}<strong>{toNle} → {host}</strong>{/if}
					</span>
					{#if solo}
						<button
							type="button"
							class="btn btn-ghost btn-sm"
							title="Show both sides, with the moves you staged"
							onclick={() => (view = "both")}
						>
							Show both
						</button>
					{/if}
					<button
						type="button"
						class="btn btn-ghost btn-sm"
						disabled={applying}
						onclick={() => {
							staged.clear();
							stagedNote = null;
						}}
					>
						Discard
					</button>
					<button
						type="button"
						class="btn btn-primary btn-sm"
						disabled={busy}
						title={deleting ? `Deletes ${deleting} marker${deleting === 1 ? "" : "s"}` : undefined}
						onclick={apply}
					>
						{#if applying}<span class="loading loading-spinner loading-xs"></span>{/if}
						Apply {staged.size}
					</button>
				</div>
			{:else if solo}
				<p class="text-center text-xs text-base-content/60">
					Only the markers in {sideName(solo)}.
					<button type="button" class="link" onclick={() => (view = "both")}>
						Show both sides
					</button>
					to move markers across.
				</p>
			{:else}
				<p class="text-center text-xs text-base-content/60">
					Click an arrow to move a marker across. Nothing changes until you apply.
				</p>
			{/if}
			<button
				type="button"
				class="btn btn-ghost btn-xs text-base-content/60"
				disabled={!onHistory}
				onclick={onHistory}
			>
				<HistoryIcon size={12} /> History
			</button>
		</div>
	{/if}
</div>

<style>
	@supports (top: anchor(bottom)) {
		#program-actions {
			position-anchor: auto;
			inset: anchor(bottom) auto auto 1rem;
			margin: 0.25rem 0;
			position-try-fallbacks: flip-block;
		}
	}
</style>
