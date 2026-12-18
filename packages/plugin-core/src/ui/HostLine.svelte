<script lang="ts">
	import ChevronDown from "@lucide/svelte/icons/chevron-down";
	import HostLogo from "./HostLogo.svelte";
	import { hostInfo } from "./hosts";

	// Only Desktop switches programs. In the plugins the title opens the current timeline's details.
	interface Props {
		// Capabilities.hostName, null until the program has answered once
		hostName: string | null;
		status: "connecting" | "connected" | "disconnected";
		timelineName: string | null;
		// none inside a dropdown, which opens on focus
		onDetails?: () => void;
		class?: string;
	}

	let { hostName, status, timelineName, onDetails, class: className = "" }: Props = $props();

	let button = $state<HTMLButtonElement>();

	// Opens a dropdown around the line from elsewhere, e.g. "Change program…"
	export function focus() {
		button?.focus();
	}

	// Resolve has a separate window. Adobe panels already sit inside the named program.
	const showProgram = $derived(!onDetails || hostName === "Resolve");
	const program = $derived(showProgram && hostName ? hostInfo(hostName).displayName : null);
	const what = $derived(
		status === "connecting"
			? "Connecting…"
			: status === "disconnected"
				? "Not connected"
				: (timelineName ?? "No timeline open"),
	);
</script>

<button
	bind:this={button}
	type="button"
	class={[
		"min-w-0 gap-2 px-2",
		onDetails
			? "flex h-8 cursor-pointer items-center rounded-sm text-left font-medium hover:underline underline-offset-4"
			: "btn btn-ghost btn-sm justify-start border-base-content/15 font-normal",
		className,
	]}
	title={onDetails
		? `Timeline details · ${what}`
		: ["Change program", program, what].filter(Boolean).join(" · ")}
	data-guide="sync-to-nle/program"
	onclick={onDetails}
>
	{#if showProgram && hostName}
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
		{#if program}<strong>{program}</strong> ·{/if}
		<span class={[status !== "connected" || !timelineName ? "text-base-content/60" : ""]}>
			{what}
		</span>
	</span>
	{#if !onDetails}
		<ChevronDown class="ms-auto size-3.5 shrink-0 text-base-content/50" />
	{/if}
</button>
