<script lang="ts">
	import ChevronDown from "@lucide/svelte/icons/chevron-down";
	import HostLogo from "./HostLogo.svelte";
	import { hostInfo } from "./hosts";

	// The program in one line of the header: logo, connection and the open timeline. A click opens
	// the details (HostDetailsModal).
	interface Props {
		// Capabilities.hostName, null until the program has answered once
		hostName: string | null;
		status: "connecting" | "connected" | "disconnected";
		timelineName: string | null;
		onclick: () => void;
		class?: string;
	}

	let { hostName, status, timelineName, onclick, class: className = "" }: Props = $props();

	const what = $derived(
		status === "connecting"
			? "Connecting…"
			: status === "disconnected"
				? "Not connected"
				: (timelineName ?? "No timeline open"),
	);
</script>

<button
	type="button"
	class={[
		"btn btn-ghost btn-sm min-w-0 justify-start gap-2 border-base-content/15 px-2 font-normal",
		className,
	]}
	title="The program and its open timeline"
	data-guide="sync-to-nle/program"
	{onclick}
>
	{#if hostName}
		<HostLogo {hostName} class="size-5 shrink-0" />
	{/if}
	<span
		class={[
			"size-2 shrink-0 rounded-full",
			status === "connected"
				? "bg-success"
				: status === "connecting"
					? "animate-pulse bg-base-content/40"
					: "bg-error",
		]}
		aria-hidden="true"
	></span>
	<span class="min-w-0 truncate">
		{#if hostName}<strong>{hostInfo(hostName).displayName}</strong> ·{/if}
		<span class={[status !== "connected" || !timelineName ? "text-base-content/60" : ""]}>
			{what}
		</span>
	</span>
	<ChevronDown class="ms-auto size-3.5 shrink-0 text-base-content/50" />
</button>
