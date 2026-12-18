<script lang="ts">
	// docs/guides/tutorials/sync-to-nle.md: keep both in step.
	// The plugin's panel, from the program to PostPin, and markers there and back once. It all
	// happens in the plugin, so most steps go on with "Next" and a screenshot of the panel's tab
	// shows where.
	// The two syncs leave a marker set on the server: those steps wait for it (getPluginTutorial).
	import { untrack } from "svelte";
	import { goto } from "$app/navigation";
	import ArrowLeft from "@lucide/svelte/icons/arrow-left";
	import ArrowRight from "@lucide/svelte/icons/arrow-right";
	import CircleCheck from "@lucide/svelte/icons/circle-check";
	import HistoryIcon from "@lucide/svelte/icons/history";
	import { GuideStatus } from "@postpin-io/shared/db/enums";
	import { GUIDE_STYLE } from "#lib/guides.ts";
	import { programByHost, type PluginProgram } from "#lib/plugin-programs.ts";
	import TutorialShell from "../TutorialShell.svelte";
	import { showGuideFeedback } from "../guide-feedback.svelte.ts";
	import { getPluginTutorial, type GuideProgressEntry } from "../guides.remote.ts";
	import PluginPanelShot, {
		type PanelArea,
		type PanelProgram,
		type PanelShot,
	} from "./PluginPanelShot.svelte";

	const STEPS = [
		"open-plugin",
		"program",
		"upload-to",
		"render-upload",
		"render-to-disk",
		"exchange-with",
		"markers",
		"to-program",
		"see-markers",
		"add-marker",
		"to-postpin",
		"history",
		"done",
	] as const;
	type Step = (typeof STEPS)[number];

	const LABELS: Record<Step, string> = {
		"open-plugin": "Open the plugin",
		program: "The program",
		"upload-to": "Upload to",
		"render-upload": "Render & Upload",
		"render-to-disk": "Render to disk",
		"exchange-with": "The export",
		markers: "Markers",
		"to-program": "Bring them over",
		"see-markers": "On the timeline",
		"add-marker": "Add one",
		"to-postpin": "Send it back",
		history: "History",
		done: "Done",
	};

	/** Where each step is in the panel: the tab and the area in it */
	const AREAS: Record<Step, { shot: PanelShot; area: PanelArea | null }> = {
		"open-plugin": { shot: "upload", area: null },
		program: { shot: "upload", area: "program" },
		"upload-to": { shot: "upload", area: "upload-to" },
		"render-upload": { shot: "upload", area: "render-upload" },
		"render-to-disk": { shot: "upload", area: "render-to-disk" },
		"exchange-with": { shot: "markers", area: "exchange-with" },
		markers: { shot: "markers", area: "markers-tab" },
		"to-program": { shot: "markers", area: "get-all" },
		"see-markers": { shot: "markers", area: "program" },
		"add-marker": { shot: "markers", area: "program" },
		"to-postpin": { shot: "markers", area: "send-all" },
		history: { shot: "markers", area: "history" },
		done: { shot: "upload", area: null },
	};

	/** The screenshot per program (plugin-core: run screenshots) */
	const SHOTS: Record<string, PanelProgram> = {
		Resolve: "resolve",
		"Premiere Pro": "premiere",
		"After Effects": "aftereffects",
		"Pro Tools": "protools",
	};

	interface Props {
		progress: GuideProgressEntry | undefined;
		save: (status: GuideStatus, step?: string, context?: Record<string, string>) => Promise<void>;
	}
	let { progress, save }: Props = $props();

	const style = GUIDE_STYLE.tutorial;

	const tutorialQuery = getPluginTutorial();
	const info = $derived(await tutorialQuery);

	// Before the first sync and without a signed-in plugin nothing says which program it is
	const FALLBACK: Pick<
		PluginProgram,
		"hostName" | "name" | "clientId" | "plugin" | "marker" | "renderToDisk"
	> = {
		hostName: "",
		name: "your editing program",
		clientId: "",
		plugin: "the PostPin plugin",
		marker: { one: "marker", many: "markers" },
		renderToDisk: false,
	};
	const program = $derived(programByHost(info.program) ?? FALLBACK);
	const m = $derived(program.marker);
	const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

	// Only programs that can render to disk get that step
	const steps = $derived(STEPS.filter((s) => s !== "render-to-disk" || program.renderToDisk));

	// Taken over once: from here on this component is ahead of what is stored
	const stored = untrack(() => $state.snapshot(progress));
	let step = $state<Step>(
		STEPS.includes(stored?.step as Step) ? (stored!.step as Step) : "open-plugin",
	);
	$effect.pre(() => {
		// render to disk isn't there for this program (any more)
		if (!steps.includes(step)) step = "exchange-with";
	});

	// The marker sets there were when a waiting step began: only a newer one counts
	let pullBefore = $state(untrack(() => stored?.context?.pullBefore ?? ""));
	let pushBefore = $state(untrack(() => stored?.context?.pushBefore ?? ""));
	// The export the marker went to, for "Open your export"
	let pushHref = $state(untrack(() => stored?.context?.pushHref ?? ""));

	const context = () => ({ pullBefore, pushBefore, pushHref });

	async function moveTo(next: Step) {
		if (next === "to-program" || next === "to-postpin") {
			// what's on the server now is "before": a sync from earlier doesn't count
			await tutorialQuery.refresh().catch(() => {});
			const now = tutorialQuery.current;
			if (next === "to-program") pullBefore = now?.pullId ?? "";
			else pushBefore = now?.push?.id ?? "";
		}
		step = next;
		await save(GuideStatus.STARTED, next, context());
	}

	const offset = (by: number) => steps[steps.indexOf(step) + by]!;

	// First visit: store where it started, so a reload goes on there
	$effect(() => {
		if (!stored) untrack(() => moveTo(step));
	});

	// A sync shows up as a new marker set
	$effect(() => {
		if (step === "to-program" && info.pullId && info.pullId !== pullBefore) {
			untrack(() => {
				showGuideFeedback(`Your ${m.many} are in ${program.name}`, "tutorial");
				void moveTo("see-markers");
			});
		} else if (step === "to-postpin" && info.push && info.push.id !== pushBefore) {
			const href = info.push.href;
			untrack(() => {
				pushHref = href ?? "";
				showGuideFeedback(`Your ${m.one} is in PostPin`, "tutorial");
				void moveTo("history");
			});
		}
	});

	// The sync happens in the plugin: look for it every few seconds
	$effect(() => {
		if (step !== "to-program" && step !== "to-postpin") return;
		const interval = setInterval(() => {
			if (!document.hidden) void tutorialQuery.refresh();
		}, 3000);
		return () => clearInterval(interval);
	});

	const exportPath = $derived(
		info.export
			? `${info.export.project} › ${info.export.timeline} › ${info.export.name}`
			: `an export with ${m.many}`,
	);
	const openHref = $derived(pushHref || info.export?.href || "");

	async function finish(open: boolean) {
		await save(GuideStatus.COMPLETED);
		if (open && openHref) await goto(openHref);
	}
</script>

{#snippet nav(next = true)}
	<div class="flex flex-wrap items-center justify-between gap-3">
		{#if step !== steps[0]}
			<button type="button" class="btn btn-ghost" onclick={() => moveTo(offset(-1))}>
				<ArrowLeft size={18} />
				Back
			</button>
		{:else}
			<span></span>
		{/if}
		{#if next}
			<button type="button" class="btn btn-lg {style.button}" onclick={() => moveTo(offset(1))}>
				Next
				<ArrowRight size={18} />
			</button>
		{/if}
	</div>
{/snippet}

{#snippet waiting(text: string)}
	<div class="flex items-center gap-3 text-base-content/70" role="status" aria-live="polite">
		<span class="loading loading-sm loading-spinner {style.text}"></span>
		{text}
	</div>
{/snippet}

<TutorialShell
	guideId="sync-to-nle"
	wide
	steps={steps.map((s) => LABELS[s])}
	current={steps.indexOf(step)}
	onskip={() => save(GuideStatus.SKIPPED)}
>
	{#if step === "done"}
		<div class="flex flex-col items-center gap-3 text-center">
			<CircleCheck class="size-14 text-success" />
			<h2 class="text-2xl font-bold">You're set up in {program.name}</h2>
			<p class="text-base-content/70">
				Bring the {m.many} over before you start and send them back when you're done; only what changed
				travels.
			</p>
			<p class="text-sm text-base-content/60">More under PostPin Guides in the account menu.</p>
		</div>
		<div class="flex flex-wrap justify-center gap-3">
			{#if openHref}
				<button type="button" class="btn btn-lg {style.button}" onclick={() => finish(true)}>
					Open your export
				</button>
			{/if}
			<button
				type="button"
				class="btn btn-lg {openHref ? 'btn-ghost' : style.button}"
				onclick={() => finish(false)}
			>
				Done
			</button>
		</div>
	{:else}
		<!-- The panel is narrow and tall like a docked one: beside the text when there's room -->
		<div class="flex flex-col gap-6 md:flex-row md:items-start">
			<div class="mx-auto w-full max-w-xs shrink-0 md:mx-0 md:w-80">
				<PluginPanelShot
					program={SHOTS[program.hostName] ?? "resolve"}
					programName={program.name}
					shot={AREAS[step].shot}
					highlight={AREAS[step].area}
				/>
			</div>
			<div class="flex min-w-0 flex-1 flex-col gap-4">
				{#if step === "open-plugin"}
					<h2 class="text-2xl font-bold">Open the plugin</h2>
					<p class="text-base-content/70">
						{#if program.hostName === "Pro Tools"}
							Open PostPin Desktop next to Pro Tools, with the session you're working on.
						{:else if program.hostName === "SoundCraft"}
							Open PostPin Desktop and pick SoundCraft in the program menu at the top, with the
							session you're working on.
						{:else if program.hostName === "Baselight"}
							Open PostPin Desktop and pick Baselight in the program menu at the top, with the scene
							you're working on open in Baselight.
						{:else if program.plugin === "PostPin Desktop"}
							Open PostPin Desktop and pick {program.name} in the program menu at the top, with the project
							you're working on.
						{:else}
							Open the PostPin plugin in {program.name}, with the timeline you're working on.
						{/if}
					</p>
					{@render nav()}
				{:else if step === "program"}
					<h2 class="text-2xl font-bold">{capitalized(program.name)}</h2>
					<p class="text-base-content/70">
						The plugin automatically picks the timeline that's open in {program.name}.
					</p>
					{@render nav()}
				{:else if step === "upload-to"}
					<h2 class="text-2xl font-bold">Where exports go</h2>
					<p class="text-base-content/70">
						In <strong>Render & Upload</strong>, choose the PostPin timeline for your exports under
						<strong>To</strong>.
					</p>
					{@render nav()}
				{:else if step === "render-upload"}
					<h2 class="text-2xl font-bold">Render & Upload</h2>
					<p class="text-base-content/70">
						Renders your timeline and uploads it to PostPin for review.
					</p>
					{@render nav()}
				{:else if step === "render-to-disk"}
					<h2 class="text-2xl font-bold">Also a file for you</h2>
					<p class="text-base-content/70">
						Turn on <strong>Also render to disk</strong> to save a second file while the review
						uploads.
						{#if program.hostName === "Premiere Pro"}
							Choose an Adobe export preset (.epr) and a folder.
						{:else}
							Choose a render preset and a folder.
						{/if}
					</p>
					{@render nav()}
				{:else if step === "exchange-with"}
					<h2 class="text-2xl font-bold">Choose the export for {m.many}</h2>
					<p class="text-base-content/70">
						In <strong>Markers</strong>, choose the export whose {m.many} you want next to PostPin, for
						now: <strong class="break-words">{exportPath}</strong>. The plugin remembers it for this
						timeline.
					</p>
					{@render nav()}
				{:else if step === "markers"}
					<h2 class="text-2xl font-bold">{capitalized(m.many)} go both ways</h2>
					<p class="text-base-content/70">
						<strong>Markers</strong> shows the {m.many} of {program.name} and of PostPin side by side.
						The arrows between them move a {m.one} across; nothing changes until you click
						<strong>Apply</strong>.
					</p>
					{@render nav()}
				{:else if step === "to-program"}
					<h2 class="text-2xl font-bold">Bring the {m.many} over</h2>
					<p class="text-base-content/70">
						Click <strong>Get all</strong> next to PostPin. What comes into {program.name} shows dashed;
						click <strong>Apply</strong>.
					</p>
					{@render waiting(`Waiting for the ${m.many} to arrive in ${program.name}…`)}
					<div class="flex flex-wrap items-center justify-between gap-3">
						<button type="button" class="btn btn-ghost" onclick={() => moveTo(offset(-1))}>
							<ArrowLeft size={18} />
							Back
						</button>
						<!-- the markers are there already: nothing changes, so no trace on the server -->
						<button type="button" class="link text-sm link-hover" onclick={() => moveTo(offset(1))}>
							There's nothing to get, both sides are the same
						</button>
					</div>
				{:else if step === "see-markers"}
					<h2 class="text-2xl font-bold">Your {m.many} are on the timeline</h2>
					<p class="text-base-content/70">
						A {m.one}'s category comes along as its color, and its name as a #tag in the
						description. Keep the tag, it keeps the category when the {m.one} goes back.
					</p>
					{@render nav()}
				{:else if step === "add-marker"}
					<h2 class="text-2xl font-bold">Add a {m.one}</h2>
					<p class="text-base-content/70">
						Add a {m.one} on the timeline in {program.name}, or change one. {capitalized(m.many)} without
						a #tag get a category named after their color.
					</p>
					{@render nav()}
				{:else if step === "to-postpin"}
					<h2 class="text-2xl font-bold">Send it back</h2>
					<p class="text-base-content/70">
						Back in the plugin, click <strong>Send all</strong> next to {program.name}, and click
						<strong>Apply</strong>.
					</p>
					{@render waiting(`Waiting for your ${m.one} to arrive in PostPin…`)}
					<div class="flex flex-wrap items-center justify-between gap-3">
						<button type="button" class="btn btn-ghost" onclick={() => moveTo(offset(-1))}>
							<ArrowLeft size={18} />
							Back
						</button>
						<button type="button" class="link text-sm link-hover" onclick={() => moveTo(offset(1))}>
							I did it
						</button>
					</div>
				{:else if step === "history"}
					<h2 class="text-2xl font-bold">Every sync can be undone</h2>
					<p class="text-base-content/70">
						<span class="inline-flex items-center gap-1 align-middle font-semibold"
							><HistoryIcon class="size-4" />History</span
						>
						at the top of the plugin lists every sync, with a backup taken before it. Undo brings the
						{m.many}
						back as they were; right after a sync, it's also under its message.
					</p>
					{@render nav()}
				{/if}
			</div>
		</div>
	{/if}
</TutorialShell>
