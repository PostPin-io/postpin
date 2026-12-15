<script lang="ts">
	import { page } from "$app/state";
	import { untrack } from "svelte";
	import ChevronDown from "@lucide/svelte/icons/chevron-down";
	import MonitorUp from "@lucide/svelte/icons/monitor-up";
	import Projector from "@lucide/svelte/icons/projector";
	import QrCode from "@lucide/svelte/icons/qr-code";
	import SlidersHorizontal from "@lucide/svelte/icons/sliders-horizontal";
	import { getBreadcrumbNames } from "#lib/components/layout/breadcrumbs.remote.ts";
	import {
		createScreeningLink,
		getScreeningSetup,
		getShareLinks,
		resumeScreeningLink,
	} from "#lib/components/sharing/share-links/share-links.remote.ts";
	import { formatExpiry, shareLinkUrl } from "#lib/components/sharing/share-links/share-links.ts";
	import {
		openScreeningWindow,
		requestStopScreening,
		screening,
		startScreening,
		stopScreening,
		type ScreeningIds,
	} from "./screening.svelte.ts";

	interface Props {
		ids: ScreeningIds;
		/** The video can be streamed; before that there is nothing to screen */
		ready: boolean;
	}
	let { ids, ready }: Props = $props();

	// Starts and ends a screening of this export. In the header, so desktop only: a phone has no
	// second screen to move the window to.

	// A screening needs a share link: the same right as the share button (Editor access and up).
	// The breadcrumbs' query, so cached: awaited, it changes together with the navigation
	const names = $derived(await getBreadcrumbNames(ids).catch(() => undefined));
	const mayScreen = $derived(!!names?.export?.canShare);

	const running = $derived(screening.session?.exportId === ids.exportId);

	// Revoking the link ends the screening for its guests on the server. Whoever revokes it, here
	// or elsewhere, the session of this tab must go too: otherwise the button stays on "End
	// screening" for a screening that is over.
	const sessionLink = $derived(running && mayScreen ? screening.session?.link.id : undefined);
	const sessionLinks = $derived(sessionLink ? getShareLinks(ids.exportId) : undefined);
	$effect(() => {
		const revoked = sessionLinks?.current?.some(
			(link) => link.id === sessionLink && link.status === "revoked",
		);
		if (revoked) untrack(() => stopScreening({ endLive: false }));
	});

	let dialog = $state<HTMLDialogElement>();
	// Stays true once the dialog was opened: closing it (as `start` does) must not drop the setup
	// while the command refreshes it, `existing` would turn null under the closing dialog
	let opened = $state(false);
	const setup = $derived(opened ? getScreeningSetup(ids.exportId) : undefined);
	const existing = $derived(setup?.current?.existing ?? null);
	/** With a screening link still active: carry on with it, or start a new screening */
	let choice = $state<"existing" | "new">("existing");
	// The link itself, not a flag next to `existing`: Svelte (5.57) can flush a batch whose deriveds
	// disagree (e.g. `existing` already null, a flag still true) when `startScreening` sets the
	// session while the command's refreshed setup is pending. So everything null-checks this one
	// value, and the template never reads `existing.…` directly.
	const continued = $derived(choice === "existing" ? existing : null);
	const continuing = $derived(!!continued);
	const existingSummary = $derived.by(() => {
		if (!existing) return "";
		const started = existing.createdAt.toLocaleString(undefined, {
			dateStyle: "medium",
			timeStyle: "short",
		});
		const guests = `${existing.guestCount} guest${existing.guestCount === 1 ? "" : "s"}`;
		const category = existing.categoryName ? ` · markers in "${existing.categoryName}"` : "";
		return `Started ${started} · ${guests} · ${formatExpiry(existing.expiresAt).toLowerCase()}${category}`;
	});

	let maxGuests = $state<number | null>(null);
	let busy = $state(false);
	let problem = $state<string | null>(null);
	let notice = $state<string | null>(null);

	// Whoever joined already stays: the limit of their link can't go below them
	const minGuests = $derived(Math.max(1, continued?.guestCount ?? 0));
	function suggestedLimit() {
		const current = setup?.current;
		if (!current) return null;
		return continued
			? Math.max(continued.maxGuests ?? current.defaultMaxGuests, continued.guestCount)
			: current.defaultMaxGuests;
	}
	// Once per opening: afterwards the field is the user's, also when they empty it to retype
	let prefilled = $state(false);
	$effect(() => {
		if (!setup?.current || prefilled) return;
		prefilled = true;
		maxGuests = suggestedLimit();
	});
	const valid = $derived(
		!!setup?.current &&
			maxGuests !== null &&
			Number.isInteger(maxGuests) &&
			maxGuests >= minGuests &&
			maxGuests <= setup.current.maxGuestsLimit,
	);

	function choose(next: "existing" | "new") {
		choice = next;
		maxGuests = suggestedLimit();
	}

	function toggle() {
		if (running) return requestStopScreening();
		problem = null;
		maxGuests = null;
		prefilled = false;
		choice = "existing";
		// guests may have joined, or the link expired, since the dialog was last open
		if (opened) void setup?.refresh();
		opened = true;
		dialog?.showModal();
	}

	async function start() {
		if (!valid || maxGuests === null) return;
		// First thing in the click, before any await: otherwise the browser blocks the pop-up
		const win = openScreeningWindow(ids);
		if (!win) {
			problem =
				"Your browser blocked the screening window. Allow pop-ups for this site and try again.";
			return;
		}
		// as clicked: the setup refreshes during the awaits
		const resumed = continued;
		busy = true;
		problem = null;
		try {
			const link = resumed
				? await resumeScreeningLink({ id: resumed.id, maxGuests })
				: await createScreeningLink({
						exportId: ids.exportId,
						maxGuests,
						// for the date in the name of the screening's category
						timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
					});
			startScreening(win, link, shareLinkUrl(page.url.origin, link.token));
			notice = resumed
				? "Screening continued with the existing screening link."
				: "Screening link created. It works for 24 hours; you find it in the share links.";
			setTimeout(() => (notice = null), 6000);
			dialog?.close();
		} catch (e) {
			win.popup?.close();
			problem = (e as Error).message || "The screening could not be started.";
		} finally {
			busy = false;
		}
	}
</script>

{#if mayScreen}
	<button
		class="btn btn-square {running ? 'btn-error' : 'btn-ghost'}"
		title={running
			? "End screening"
			: ready
				? "Start a screening"
				: "Screening: the video is still processing"}
		aria-label={running ? "End screening" : "Start a screening"}
		aria-pressed={running}
		disabled={!ready && !running}
		onclick={toggle}
	>
		<span class="relative">
			<Projector size={20} />
			{#if running}
				<span class="absolute -top-1.5 -right-1.5 size-2 animate-pulse rounded-full bg-white"
				></span>
			{/if}
		</span>
	</button>

	<dialog class="modal" bind:this={dialog}>
		<div class="modal-box">
			<h3 class="flex items-center gap-2 text-lg font-bold"><Projector size={20} /> Screening</h3>
			<p class="mt-2 text-sm text-base-content/70">Review this export live with an audience.</p>
			<!-- A plain <details>: daisyUI's collapse animates the closing, and the text shows through -->
			<details class="group mt-3 rounded-box border border-base-300 bg-base-200 text-sm">
				<summary
					class="flex cursor-pointer list-none items-center justify-between px-4 py-2.5 font-medium [&::-webkit-details-marker]:hidden"
				>
					How does a screening work?
					<ChevronDown size={16} class="transition-transform group-open:rotate-180" />
				</summary>
				<ul class="grid gap-2.5 px-4 pb-3">
					<li class="flex gap-3">
						<MonitorUp size={18} class="mt-0.5 shrink-0" />
						<span>
							The video opens in its own window. Move it to the projector or external screen and go
							fullscreen.
						</span>
					</li>
					<li class="flex gap-3">
						<QrCode size={18} class="mt-0.5 shrink-0" />
						<span>
							A QR code shows before the video starts. Your guests scan it and leave their markers
							from their phones (muted, with a small video to navigate).
						</span>
					</li>
					<li class="flex gap-3">
						<SlidersHorizontal size={18} class="mt-0.5 shrink-0" />
						<span>
							You control playback from this page, and end the screening with the same button.
						</span>
					</li>
				</ul>
			</details>

			{#if setup?.error}
				<p class="mt-4 text-sm text-error">Could not prepare the screening.</p>
			{:else if !setup?.current}
				<span class="loading mt-4 loading-spinner"></span>
			{:else}
				{#if existing}
					<p class="mt-4 text-sm">A screening link for this export is still active.</p>
					<div class="mt-2 grid gap-2">
						<label
							class="flex cursor-pointer items-start gap-3 rounded-box border border-base-300 p-3 has-checked:border-primary"
						>
							<input
								type="radio"
								class="radio mt-0.5 radio-sm"
								name="screening-choice"
								checked={choice === "existing"}
								disabled={busy}
								onchange={() => choose("existing")}
							/>
							<span class="text-sm">
								<strong>Continue the existing screening</strong>
								<span class="block text-base-content/70">{existingSummary}</span>
							</span>
						</label>
						<label
							class="flex cursor-pointer items-start gap-3 rounded-box border border-base-300 p-3 has-checked:border-primary"
						>
							<input
								type="radio"
								class="radio mt-0.5 radio-sm"
								name="screening-choice"
								checked={choice === "new"}
								disabled={busy}
								onchange={() => choose("new")}
							/>
							<span class="text-sm">
								<strong>New screening</strong>
								<span class="block text-base-content/70">
									A new link and a new category for its markers. The existing link stays active.
								</span>
							</span>
						</label>
					</div>
				{/if}
				<label class="mt-3 flex items-center gap-3 text-sm">
					<span class="flex-1">
						Guest limit
						<span class="text-base-content/60">(up to {setup.current.maxGuestsLimit})</span>
					</span>
					<input
						type="number"
						class="input w-24 input-sm"
						min={minGuests}
						max={setup.current.maxGuestsLimit}
						step="1"
						required
						disabled={busy}
						bind:value={maxGuests}
					/>
				</label>
			{/if}

			{#if problem}<p role="alert" class="mt-3 text-sm text-error">{problem}</p>{/if}

			<div class="modal-action">
				<button class="btn" disabled={busy} onclick={() => dialog?.close()}>Cancel</button>
				<button class="btn btn-primary" disabled={busy || !valid} onclick={start}>
					{continuing ? "Continue screening" : "Start"}
					{#if busy}<span class="loading loading-xs loading-spinner"></span>{/if}
				</button>
			</div>
		</div>
		<form method="dialog" class="modal-backdrop"><button>close</button></form>
	</dialog>

	{#if notice}
		<div class="toast toast-center toast-top z-50">
			<div role="status" class="alert text-sm alert-success">{notice}</div>
		</div>
	{/if}
{/if}
