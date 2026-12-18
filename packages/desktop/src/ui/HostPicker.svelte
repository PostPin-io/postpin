<script lang="ts">
	import { errorMessage } from "@postpin-io/plugin-core/errors";
	import HostLogo from "@postpin-io/plugin-core/ui/HostLogo.svelte";
	import {
		DesktopAPI,
		type HostOption,
		type IDesktopAPIRenderer,
	} from "../ipc/renderer/PostPinDesktop";

	// The programs as items of the program menu in the header (plugin-core's MainScreen)
	interface Props {
		// while a render or marker action runs, switching would cut it off
		disabled: boolean;
	}

	let { disabled }: Props = $props();

	// The preload exposes every method, Partial only reflects that eipc can't prove it
	if (!DesktopAPI) throw new Error("DesktopAPI is not exposed, is the desktop preload loaded?");
	const api = DesktopAPI as IDesktopAPIRenderer;

	let hosts = $state<HostOption[]>([]);
	let selected = $state("");
	// the program being switched to
	let switching = $state<string | null>(null);
	let error = $state<string | null>(null);

	Promise.all([api.listHosts(), api.getSelectedHost()]).then(([list, id]) => {
		hosts = list;
		selected = id;
	});

	// The UI reloads, so every component starts over with the new host
	async function change(id: string) {
		if (id === selected || switching) return;
		error = null;
		switching = id;
		try {
			await api.selectHost(id);
			window.location.reload();
		} catch (err) {
			// Electron prefixes errors from the main process, keep only the message
			error = errorMessage(err).replace(/^Error invoking remote method '[^']*': (Error: )?/, "");
			switching = null;
		}
	}
</script>

{#each hosts as host (host.id)}
	<li class={[(disabled || (switching && switching !== host.id)) && "menu-disabled"]}>
		<button
			type="button"
			class={[host.id === selected && "menu-active"]}
			aria-current={host.id === selected}
			disabled={disabled || !!switching}
			onclick={() => change(host.id)}
		>
			<HostLogo hostName={host.name} class="size-5 shrink-0" />
			<span class="flex-1 truncate">{host.name}</span>
			{#if switching === host.id}
				<span class="loading loading-spinner loading-xs"></span>
			{:else if host.id === selected}
				<svg viewBox="0 0 20 20" class="size-4 shrink-0 fill-current" aria-hidden="true">
					<path
						d="M16.7 5.3a1 1 0 0 1 0 1.4l-8 8a1 1 0 0 1-1.4 0l-4-4a1 1 0 1 1 1.4-1.4L8 12.6l7.3-7.3a1 1 0 0 1 1.4 0Z"
					/>
				</svg>
			{/if}
		</button>
	</li>
{/each}
{#if error}
	<li class="px-3 py-1 text-xs break-words text-error">{error}</li>
{/if}
