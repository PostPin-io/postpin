<script lang="ts">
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
	<p class="max-w-prose text-sm">
		Remote workers take transcoding and the other media processing off this server: the
		<code>postpin-worker</code> program or its Docker image on another machine, and PostPin Desktop
		on the editors' machines. While one is online, a new upload waits up to {data.timeoutSeconds} seconds
		for a worker to pick it up, then the server processes it itself (<code
			>REMOTE_WORKER_TIMEOUT</code
		>).
	</p>
	{#if data.timeoutSeconds === 0}
		<div role="status" class="alert alert-soft text-sm alert-warning">
			<code>REMOTE_WORKER_TIMEOUT</code> is 0: remote workers are switched off, the server processes everything.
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
