<script lang="ts">
	// A select with the programs' app icons, which a native <select> can't show. Works like one:
	// the button opens the list, arrow keys move, Enter or a click picks, Escape or a click
	// outside closes.
	import HostLogo from "@postpin-io/plugin-core/ui/HostLogo.svelte";
	import type { HostOption } from "../ipc/renderer/PostPinDesktop";

	interface Props {
		hosts: HostOption[];
		selected: string;
		disabled?: boolean;
		onselect: (id: string) => void;
	}

	let { hosts, selected, disabled = false, onselect }: Props = $props();

	const id = $props.id();
	let open = $state(false);
	// the option the arrow keys are on while the list is open
	let active = $state(0);
	let root = $state<HTMLElement>();
	let button = $state<HTMLButtonElement>();
	let list = $state<HTMLUListElement>();

	const current = $derived(hosts.find((h) => h.id === selected));

	function show() {
		if (disabled || hosts.length === 0) return;
		active = Math.max(
			0,
			hosts.findIndex((h) => h.id === selected),
		);
		open = true;
		queueMicrotask(() => list?.focus());
	}

	function close(refocus = true) {
		open = false;
		if (refocus) button?.focus();
	}

	function pick(host: HostOption) {
		close();
		if (host.id !== selected) onselect(host.id);
	}

	function onListKey(event: KeyboardEvent) {
		const last = hosts.length - 1;
		const moves: Record<string, number> = {
			ArrowDown: Math.min(active + 1, last),
			ArrowUp: Math.max(active - 1, 0),
			Home: 0,
			End: last,
		};
		if (event.key in moves) {
			active = moves[event.key];
		} else if (event.key === "Enter" || event.key === " ") {
			pick(hosts[active]);
		} else if (event.key === "Escape" || event.key === "Tab") {
			close(event.key === "Escape");
		} else {
			return;
		}
		event.preventDefault();
	}

	function onButtonKey(event: KeyboardEvent) {
		if (event.key === "ArrowDown" || event.key === "ArrowUp") {
			event.preventDefault();
			show();
		}
	}

	function onWindowPointer(event: PointerEvent) {
		if (open && root && !root.contains(event.target as Node)) close(false);
	}
</script>

<svelte:window onpointerdown={onWindowPointer} />

<div class="relative" bind:this={root}>
	<button
		bind:this={button}
		type="button"
		class="select select-sm flex w-full items-center gap-2"
		aria-haspopup="listbox"
		aria-expanded={open}
		aria-controls="{id}-list"
		aria-labelledby="{id}-label {id}-value"
		{disabled}
		onclick={() => (open ? close() : show())}
		onkeydown={onButtonKey}
	>
		{#if current}
			<HostLogo hostName={current.name} class="size-5 shrink-0" />
		{/if}
		<span id="{id}-value" class="truncate">{current?.name ?? ""}</span>
	</button>

	{#if open}
		<ul
			bind:this={list}
			id="{id}-list"
			role="listbox"
			tabindex="-1"
			aria-labelledby="{id}-label"
			aria-activedescendant="{id}-{hosts[active]?.id}"
			class="absolute inset-x-0 top-full z-20 mt-1 max-h-96 overflow-y-auto rounded-box border border-base-content/10 bg-base-100 p-1 shadow-lg outline-none"
			onkeydown={onListKey}
		>
			{#each hosts as host, index (host.id)}
				<!-- svelte-ignore a11y_click_events_have_key_events (the listbox handles the keys) -->
				<li
					id="{id}-{host.id}"
					role="option"
					aria-selected={host.id === selected}
					class={[
						"flex cursor-pointer items-center gap-2 rounded-field px-2 py-1.5 text-sm",
						index === active && "bg-base-content/10",
						host.id === selected && "font-semibold",
					]}
					onpointermove={() => (active = index)}
					onclick={() => pick(host)}
				>
					<HostLogo hostName={host.name} class="size-6 shrink-0" />
					<span class="flex-1 truncate">{host.name}</span>
					{#if host.id === selected}
						<svg viewBox="0 0 20 20" class="size-4 shrink-0 fill-current" aria-hidden="true">
							<path
								d="M16.7 5.3a1 1 0 0 1 0 1.4l-8 8a1 1 0 0 1-1.4 0l-4-4a1 1 0 1 1 1.4-1.4L8 12.6l7.3-7.3a1 1 0 0 1 1.4 0Z"
							/>
						</svg>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
</div>

<span id="{id}-label" class="sr-only">Program</span>
