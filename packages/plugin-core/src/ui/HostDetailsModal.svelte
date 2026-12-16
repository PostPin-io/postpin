<script lang="ts">
	import Eraser from "@lucide/svelte/icons/eraser";
	import X from "@lucide/svelte/icons/x";
	import type { Snippet } from "svelte";
	import HostLogo from "./HostLogo.svelte";
	import { hostInfo } from "./hosts";

	// What the header's program line is short for: the connection, the open timeline and project,
	// and the actions on the program's markers as a whole
	interface Props {
		// Capabilities.hostName, null until the program has answered once
		hostName: string | null;
		status: "connecting" | "connected" | "disconnected";
		// why the program isn't reachable, set while disconnected
		error: string | null;
		onRetry: () => void;
		timelineName: string | null;
		projectName: string | null;
		thumbnailDataUrl?: string;
		// clearing needs a connected program with a timeline and no other action running
		canClear: boolean;
		onClearMarkers: () => void;
		// host app content, e.g. the program picker in PostPin Desktop
		header?: Snippet;
	}

	let {
		hostName,
		status,
		error,
		onRetry,
		timelineName,
		projectName,
		thumbnailDataUrl,
		canClear,
		onClearMarkers,
		header,
	}: Props = $props();

	let dialog: HTMLDialogElement | null = null;
	// clearing waits for a second click
	let confirming = $state(false);

	export function open() {
		confirming = false;
		dialog?.showModal();
	}

	function clear() {
		if (!confirming) {
			confirming = true;
			return;
		}
		dialog?.close();
		onClearMarkers();
	}

	const displayName = $derived(hostName ? hostInfo(hostName).displayName : "Program");
</script>

<dialog class="modal" bind:this={dialog}>
	<div class="modal-box flex max-w-md flex-col gap-4">
		<div class="flex items-center justify-between gap-2">
			<h3 class="flex min-w-0 items-center gap-2 text-lg font-bold">
				{#if hostName}<HostLogo {hostName} class="size-6 shrink-0" />{/if}
				<span class="truncate">{displayName}</span>
			</h3>
			<button
				type="button"
				class="btn btn-ghost btn-sm"
				aria-label="Close"
				onclick={() => dialog?.close()}
			>
				<X />
			</button>
		</div>

		{@render header?.()}

		{#if status === "connected"}
			<div class="flex flex-col gap-3 sm:flex-row">
				{#if thumbnailDataUrl}
					<img
						src={thumbnailDataUrl}
						alt="Frame of the open timeline"
						class="aspect-video w-full rounded-box bg-base-300 object-contain sm:w-44 sm:shrink-0"
					/>
				{/if}
				<div class="flex min-w-0 flex-col gap-2">
					<div>
						<div class="text-sm text-base-content/60">Current timeline</div>
						<div class="font-bold break-words">{timelineName ?? "No timeline open"}</div>
					</div>
					<div>
						<div class="text-sm text-base-content/60">Current project</div>
						<div class="font-bold break-words">{projectName ?? "No project open"}</div>
					</div>
				</div>
			</div>
			<div class="flex flex-col gap-1 border-t border-base-content/10 pt-3">
				<button
					type="button"
					class={["btn btn-sm self-start", confirming ? "btn-error" : "btn-outline btn-error"]}
					disabled={!canClear}
					onclick={clear}
				>
					<Eraser size={14} />
					{confirming ? "Really delete all markers?" : "Clear all markers in this timeline"}
				</button>
				<p class="text-xs text-base-content/60">
					Deletes the markers in {displayName} only. They're backed up first, the history can bring them
					back.
				</p>
			</div>
		{:else if status === "connecting"}
			<div class="flex items-center gap-2 text-base-content/60">
				<span class="loading loading-spinner loading-sm"></span>
				Connecting…
			</div>
		{:else}
			<div class="flex flex-col gap-2">
				<div class="break-words text-error">{error}</div>
				<div class="text-sm text-base-content/60">Retrying every few seconds.</div>
				<button type="button" class="btn btn-sm self-start" onclick={onRetry}>Retry now</button>
			</div>
		{/if}
	</div>
	<form method="dialog" class="modal-backdrop"><button>close</button></form>
</dialog>
