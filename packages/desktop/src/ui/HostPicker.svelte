<script lang="ts">
	import { errorMessage } from "@postpin-io/plugin-core/errors";
	import {
		DesktopAPI,
		type HostOption,
		type IDesktopAPIRenderer,
	} from "../ipc/renderer/PostPinDesktop";
	import ProgramSelect from "./ProgramSelect.svelte";

	// The preload exposes every method, Partial only reflects that eipc can't prove it
	if (!DesktopAPI) throw new Error("DesktopAPI is not exposed, is the desktop preload loaded?");
	const api = DesktopAPI as IDesktopAPIRenderer;

	let hosts = $state<HostOption[]>([]);
	let selected = $state("");
	let switching = $state(false);
	let error = $state<string | null>(null);

	Promise.all([api.listHosts(), api.getSelectedHost()]).then(([list, id]) => {
		hosts = list;
		selected = id;
	});

	// The UI reloads, so every component starts over with the new host
	async function change(id: string) {
		error = null;
		switching = true;
		try {
			await api.selectHost(id);
			window.location.reload();
		} catch (err) {
			// Electron prefixes errors from the main process, keep only the message
			error = errorMessage(err).replace(/^Error invoking remote method '[^']*': (Error: )?/, "");
			switching = false;
		}
	}
</script>

<div class="flex flex-col gap-1 pr-8">
	<span class="text-sm text-base-content/60" aria-hidden="true">Program</span>
	<ProgramSelect {hosts} {selected} disabled={switching} onselect={change} />
	{#if error}
		<span class="text-sm text-error">{error}</span>
	{/if}
</div>
