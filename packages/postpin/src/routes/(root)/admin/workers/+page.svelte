<script lang="ts">
	import Info from "@lucide/svelte/icons/info";
	import PageMeta from "#lib/components/layout/PageMeta.svelte";
	import WorkersPanel from "#lib/components/workers/WorkersPanel.svelte";
	import {
		createInstanceWorkerKey,
		deleteInstanceWorkerKey,
		getInstanceWorkers,
	} from "../workers.remote";

	const data = $derived(await getInstanceWorkers());
</script>

<PageMeta
	title="Workers"
	description="Remote workers that process media for this PostPin instance."
/>

<div class="space-y-6">
	<p class="flex items-center gap-1.5 text-sm">
		Other machines can process the uploads instead of this server.
		<span
			class="tooltip tooltip-bottom"
			data-tip="The postpin-worker program or its Docker image on another machine, and PostPin Desktop on the editors' machines. While one is online, a new upload waits up to {data.timeoutSeconds} seconds for a worker to take it, then this server processes it itself."
		>
			<Info size={14} class="cursor-help text-base-content/60" />
		</span>
	</p>
	{#if data.timeoutSeconds === 0}
		<div role="status" class="alert alert-soft text-sm alert-warning">
			Remote workers are switched off on this server: it processes every upload itself.
		</div>
	{/if}
	<WorkersPanel
		keys={data.keys}
		workers={data.workers}
		serverUrl={data.serverUrl}
		scope="instance"
		createKey={(name) => createInstanceWorkerKey({ name })}
		deleteKey={(id) => deleteInstanceWorkerKey(id)}
	/>
</div>
