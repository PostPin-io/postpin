<script lang="ts">
	import PageMeta from "#lib/components/layout/PageMeta.svelte";
	import WorkersPanel from "#lib/components/workers/WorkersPanel.svelte";
	import {
		createInstanceWorkerKey,
		deleteInstanceWorkerKey,
		getInstanceWorkers,
	} from "../workers.remote";

	const data = $derived(await getInstanceWorkers());

	// status, current task and last seen stay current while the page is open
	$effect(() => {
		const timer = setInterval(() => {
			if (!document.hidden) void getInstanceWorkers().refresh();
		}, 10_000);
		return () => clearInterval(timer);
	});
</script>

<PageMeta
	title="Workers"
	description="Remote workers that process media for this PostPin instance."
/>

<div class="space-y-6">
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
		workersInfo={`Other machines process the uploads instead of this server: the postpin-worker program or its Docker image, and PostPin Desktop on the editors' machines. This list has every worker connected to this server, with an instance key, an organization's key, or a PostPin Desktop. While one is online, a new upload waits up to ${data.timeoutSeconds} seconds for a worker to take it, then this server processes it itself.`}
		createKey={(name) => createInstanceWorkerKey({ name })}
		deleteKey={(id) => deleteInstanceWorkerKey(id)}
	/>
</div>
