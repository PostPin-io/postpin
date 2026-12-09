<script lang="ts">
	import { untrack } from "svelte";
	import CalendarDays from "@lucide/svelte/icons/calendar-days";
	import Check from "@lucide/svelte/icons/check";
	import X from "@lucide/svelte/icons/x";
	import {
		NOTE_MAX_LENGTH,
		SHARE_LINK_PRESET_IDS,
		type ShareLinkPreset,
	} from "@postpin-io/shared/logic/share-links";
	import PanelLayout from "./PanelLayout.svelte";
	import {
		customDateRange,
		endOfDay,
		isValidCustomDate,
		remainingTime,
		type ShareLinkFormValues,
	} from "./share-links.ts";

	interface Props {
		initial: ShareLinkFormValues;
		/** Offers "keep" for the expiry */
		editing?: boolean;
		/** Editing: the link's current expiry (null = never), shown on the "keep" option */
		currentExpiresAt?: Date | null;
		submitLabel: string;
		busy?: boolean;
		onsubmit: (values: ShareLinkFormValues) => void;
		oncancel?: () => void;
	}
	let {
		initial,
		editing = false,
		currentExpiresAt,
		submitLabel,
		busy = false,
		onsubmit,
		oncancel,
	}: Props = $props();

	// Copied once: the form edits its own copy until it is submitted
	let values = $state(untrack(() => ({ ...initial })));

	// null = keep the current expiry (editing only). The calendar button ("custom") comes after.
	const presets = $derived<(ShareLinkPreset | null)[]>(
		editing ? [null, ...SHARE_LINK_PRESET_IDS] : SHARE_LINK_PRESET_IDS,
	);
	const PRESET_TITLES: Record<ShareLinkPreset, string> = {
		"24h": "24 hours from now",
		"7d": "7 days from now",
		"30d": "30 days from now",
		never: "Works until it is deleted",
	};
	// Read once: the form isn't open across midnight long enough to matter
	const dateRange = customDateRange();
	const customInvalid = $derived(
		values.preset === "custom" && !isValidCustomDate(values.customDate),
	);
	const customEnd = $derived(values.preset === "custom" ? endOfDay(values.customDate) : null);
	// "14 Dec" on the calendar button, with the year when it isn't this one
	const customLabel = $derived(
		customEnd?.toLocaleDateString("en-GB", {
			day: "numeric",
			month: "short",
			year: customEnd.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
		}),
	);

	// The date input stays hidden: the calendar button opens the browser's picker on it
	let dateInput = $state<HTMLInputElement>();
	function pickDate() {
		if (!dateInput) return;
		try {
			dateInput.showPicker();
		} catch {
			// no picker API (or not allowed right now): focusing lets the keyboard enter a day
			dateInput.focus();
		}
	}
	function datePicked() {
		if (!dateInput?.value) return;
		values.customDate = dateInput.value;
		values.preset = "custom";
	}
	const current = $derived(currentExpiresAt !== undefined ? remainingTime(currentExpiresAt) : null);
	// "keep" leaves the expiry as it is; the other options count from now
	const keepLabel = $derived(
		currentExpiresAt === null
			? "keep infinitely"
			: current
				? current.text === "expired"
					? "expired"
					: `${current.text} left`
				: "keep",
	);
	const keepTitle = $derived(
		currentExpiresAt === null
			? "Keep it without expiry. The other options count from now."
			: currentExpiresAt
				? `Keep the current expiry (${currentExpiresAt.toLocaleString()}). The other options count from now.`
				: "Keep the current expiry",
	);

	function toggle(part: "timeline" | "markers") {
		if (part === "timeline") values.timelinePanelVisible = !values.timelinePanelVisible;
		else values.markerPanelVisible = !values.markerPanelVisible;
	}

	function submit(event: SubmitEvent) {
		event.preventDefault();
		onsubmit($state.snapshot(values));
	}
</script>

<form
	class="flex flex-col gap-2.5 rounded-box border-2 border-base-content/50 p-3"
	onsubmit={submit}
>
	<!-- Panels on the left, the note right next to them at the same height -->
	<div class="flex flex-wrap items-stretch gap-3" data-guide="share-link/panels">
		<PanelLayout
			timeline={values.timelinePanelVisible}
			markers={values.markerPanelVisible}
			ontoggle={toggle}
		/>
		<label class="flex min-w-50 flex-1">
			<span class="sr-only">Note</span>
			<textarea
				class="textarea min-h-24 w-full flex-1 resize-none textarea-sm"
				maxlength={NOTE_MAX_LENGTH}
				placeholder="Note: shown in the player and added to the e-mail"
				bind:value={values.note}
				disabled={busy}></textarea>
		</label>
	</div>

	<!-- Slim bar: expiry, note length, cancel and save -->
	<div class="flex flex-wrap items-center justify-between gap-2 border-t border-base-300 pt-2.5">
		<div class="flex min-w-0 flex-wrap items-center gap-2">
			<!-- relative: the hidden date input sits under the calendar button, where its picker opens -->
			<div class="relative">
				<div class="join" data-guide="share-link/expiry">
					{#each presets as preset (preset ?? "keep")}
						<button
							type="button"
							class="btn join-item btn-xs {values.preset === preset ? 'btn-neutral' : ''}"
							aria-pressed={values.preset === preset}
							title={preset ? PRESET_TITLES[preset] : keepTitle}
							disabled={busy}
							onclick={() => (values.preset = preset)}
						>
							{preset === "never" ? "infinitely" : (preset ?? keepLabel)}
						</button>
					{/each}
					<!-- A day of your choice: the button shows it once picked, a click picks another -->
					<button
						type="button"
						class="btn join-item btn-xs {values.preset === 'custom' ? 'btn-neutral' : ''}"
						class:btn-error={customInvalid}
						aria-pressed={values.preset === "custom"}
						aria-label={customEnd ? `Until the end of ${customLabel}` : "Pick a day"}
						title={customEnd
							? `Until the end of ${customEnd.toLocaleDateString()}. Click to pick another day.`
							: "Until the end of a day you pick"}
						disabled={busy}
						onclick={pickDate}
					>
						<CalendarDays size={14} />
						{#if values.preset === "custom" && customLabel}{customLabel}{/if}
					</button>
				</div>
				<input
					bind:this={dateInput}
					type="date"
					class="pointer-events-none absolute right-0 bottom-0 size-px opacity-0"
					tabindex="-1"
					aria-hidden="true"
					min={dateRange.min}
					max={dateRange.max}
					value={values.customDate}
					onchange={datePicked}
				/>
			</div>
		</div>

		<div class="ml-auto flex shrink-0 items-center gap-2">
			<span class="text-xs whitespace-nowrap text-base-content/50">
				{#if values.note.length}{values.note.length} / {NOTE_MAX_LENGTH}{/if}
			</span>
			{#if oncancel}
				<button
					type="button"
					class="btn btn-square btn-sm"
					title="Cancel"
					aria-label="Cancel"
					disabled={busy}
					onclick={oncancel}
				>
					<X size={16} />
				</button>
			{/if}
			<button
				class="btn btn-square btn-primary btn-sm"
				title={submitLabel}
				aria-label={submitLabel}
				data-guide="share-link/save"
				disabled={busy || customInvalid}
			>
				{#if busy}<span class="loading loading-xs loading-spinner"></span>{:else}<Check
						size={16}
					/>{/if}
			</button>
		</div>
	</div>
</form>
