<script lang="ts">
	import { getConfig } from "@postpin-io/api-client-ts";
	import type { Client } from "@postpin-io/api-client-ts/client";
	import { formatReviewEncoder } from "./format";
	import ArrowLeft from "@lucide/svelte/icons/arrow-left";
	import BookOpen from "@lucide/svelte/icons/book-open";
	import ChevronRight from "@lucide/svelte/icons/chevron-right";
	import ExternalLink from "@lucide/svelte/icons/external-link";
	import PostPinLogo from "./PostPinLogo.svelte";
	import X from "@lucide/svelte/icons/x";
	import type { Account } from "./account";
	import { getBridges, getBuild } from "./context";
	import HostLogo from "./HostLogo.svelte";
	import { hostInfo } from "./hosts";

	interface Props {
		account: Account;
		client: Client;
		projectId?: string;
		lastReviewEncoder: string | null;
		serverUrl: string;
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

	let {
		account,
		client,
		projectId,
		lastReviewEncoder,
		serverUrl,
		hostName,
		status,
		error,
		onRetry,
		timelineName,
		projectName,
		thumbnailDataUrl,
	}: Props = $props();

	const { host } = getBridges();
	const build = getBuild();
	const links = [
		{ label: "Docs", url: "https://docs.postpin.io" },
		{ label: "GitHub", url: "https://github.com/PostPin-io/postpin" },
	];
	let dialog: HTMLDialogElement | null = null;

	let licenses = $state(false);

	let preferred = $state<Promise<string | null>>();

	async function preferredEncoder() {
		if (!host.transcode || !host.getReviewEncoder) return "server";
		const { data } = await getConfig({
			client,
			...(projectId && { query: { project: projectId } }),
			throwOnError: true,
		});
		if (data.transcode.mode !== "plugin") return "server";
		return host.getReviewEncoder();
	}

	// A CPU retry can change the preferred encoder while Info is open.
	export function refreshEncoder() {
		if (dialog?.open) preferred = preferredEncoder().catch(() => null);
	}

	export function open() {
		licenses = false;
		dialog?.showModal();
		refreshEncoder();
	}

	const displayName = $derived(hostName ? hostInfo(hostName).displayName : "Program");
</script>

<dialog class="modal" bind:this={dialog} aria-labelledby="info-title">
	<div class="modal-box flex max-w-md flex-col gap-4 text-sm" class:pb-4={!licenses}>
		<div class="flex items-center justify-between gap-2">
			{#if licenses}
				<button
					type="button"
					class="btn btn-ghost btn-sm btn-square"
					aria-label="Back to Info"
					onclick={() => (licenses = false)}
				>
					<ArrowLeft size={16} />
				</button>
				<h3 id="info-title" class="flex-1 text-base font-semibold">Open source licenses</h3>
			{:else}
				<PostPinLogo class="size-8 shrink-0" />
				<div class="min-w-0 flex-1">
					<h3 id="info-title" class="text-base font-bold">{build.product}</h3>
					<div class="flex flex-wrap items-center gap-x-3 gap-y-1">
						<span class="select-text text-base-content/65">Version {build.version}</span>
						{#each links as link (link.url)}
							<button
								type="button"
								class="link link-hover inline-flex items-center gap-1"
								title={link.url}
								onclick={() => host.openInBrowser(link.url)}
							>
								{link.label}
								<ExternalLink size={12} />
							</button>
						{/each}
					</div>
				</div>
			{/if}
			<button
				type="button"
				class="btn btn-ghost btn-sm btn-square"
				aria-label="Close"
				onclick={() => dialog?.close()}
			>
				<X size={16} />
			</button>
		</div>
		{#if licenses}
			<iframe
				title="Open source licenses"
				sandbox="allow-same-origin"
				src="./licenses.html"
				class="h-[60vh] w-full"
			></iframe>
		{:else}
			<div class="min-h-0 overflow-y-auto">
				{#if account.name || account.email}
					<div class="mb-3 select-text wrap-anywhere">
						<div class="text-xs text-base-content/60">Signed in as</div>
						<div class="font-medium">{account.name || account.email}</div>
						{#if account.name && account.email}
							<div class="text-xs text-base-content/70">{account.email}</div>
						{/if}
					</div>
				{/if}
				<div>
					<div class="text-xs text-base-content/60">Server</div>
					<div class="select-text font-medium wrap-anywhere">{serverUrl}</div>
				</div>
				<div class="mt-3">
					<div class="text-xs text-base-content/60">Review encoding · H.264</div>
					<dl class="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1" aria-live="polite">
						<dt class="text-base-content/70">Preferred</dt>
						<dd class="select-text font-medium">
							{#await preferred}
								Checking encoder…
							{:then encoder}
								{encoder ? formatReviewEncoder(encoder) : "Couldn’t check the encoder"}
							{/await}
						</dd>
						{#if lastReviewEncoder}
							<dt class="text-base-content/70">Last upload</dt>
							<dd class="select-text font-medium">{formatReviewEncoder(lastReviewEncoder)}</dd>
						{/if}
					</dl>
				</div>
				<div class="mt-4 mb-3 flex items-center gap-2 border-t border-base-content/10 pt-4">
					{#if hostName}<HostLogo {hostName} class="size-5 shrink-0" />{/if}
					<span class="font-semibold">{displayName}</span>
					{#if status === "connected"}
						<span class="badge badge-sm badge-soft badge-success">Connected</span>
					{:else if status === "disconnected"}
						<span class="badge badge-sm badge-soft badge-error">Disconnected</span>
					{/if}
				</div>
				{#if status === "connected"}
					<div class="flex flex-wrap gap-3">
						{#if thumbnailDataUrl}
							<img
								src={thumbnailDataUrl}
								alt="Frame of the open timeline"
								class="aspect-video w-32 self-start rounded-box bg-base-300 object-contain"
							/>
						{/if}
						<div class="flex min-w-0 flex-1 basis-36 flex-col gap-2">
							<div>
								<div class="text-xs text-base-content/60">Current timeline</div>
								<div class="select-text font-medium wrap-anywhere">
									{timelineName ?? "No timeline open"}
								</div>
							</div>
							<div>
								<div class="text-xs text-base-content/60">Current project</div>
								<div class="select-text font-medium wrap-anywhere">
									{projectName ?? "No project open"}
								</div>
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
			<div class="border-t border-base-content/10 pt-4">
				<button
					type="button"
					class="flex w-full cursor-pointer items-center gap-2 rounded-lg px-3 py-2.5 text-left hover:bg-base-content/5 active:bg-base-content/10"
					onclick={() => (licenses = true)}
				>
					<BookOpen size={15} /> Open source licenses
					<ChevronRight class="ms-auto text-base-content/60" size={15} />
				</button>
			</div>
		{/if}
	</div>
	<form method="dialog" class="modal-backdrop"><button>close</button></form>
</dialog>
