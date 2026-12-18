<script lang="ts">
	import X from "@lucide/svelte/icons/x";
	import HostLogo from "./HostLogo.svelte";
	import { hostInfo } from "./hosts";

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
	}

	let { hostName, status, error, onRetry, timelineName, projectName, thumbnailDataUrl }: Props =
		$props();

	let dialog: HTMLDialogElement | null = null;
	export function open() {
		dialog?.showModal();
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
