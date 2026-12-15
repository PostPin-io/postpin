<script lang="ts">
	import PageMeta from "#lib/components/layout/PageMeta.svelte";
	import WorkersPanel from "#lib/components/workers/WorkersPanel.svelte";
	import { page } from "$app/state";
	import type { PageProps } from "./$types";
	import {
		createOrganizationWorkerKey,
		deleteOrganizationWorkerKey,
		getOrganizationWorkers,
		updateWorkerSettings,
	} from "./workers.remote";

	let { data: layout }: PageProps = $props();
	const slug = $derived(page.params.organization!);
	const data = $derived(layout.canEditSettings ? await getOrganizationWorkers(slug) : null);

	// status, current task and last seen stay current while the page is open
	$effect(() => {
		if (!layout.canEditSettings) return;
		const workers = getOrganizationWorkers(slug);
		const timer = setInterval(() => {
			if (!document.hidden) void workers.refresh();
		}, 10_000);
		return () => clearInterval(timer);
	});

	let saving = $state(false);
	let problem = $state<string | null>(null);

	async function save(change: {
		allowDesktopWorkers?: boolean;
		clientTranscode?: "ALLOWED" | "DISABLED" | "REQUIRED";
	}) {
		saving = true;
		problem = null;
		try {
			await updateWorkerSettings({ slug, ...change });
		} catch (e) {
			problem = (e as { body?: { message?: string } }).body?.message ?? (e as Error).message;
		} finally {
			saving = false;
		}
	}
</script>

<PageMeta title="Workers" description="Where this organization's media are processed." />

<div class="flex flex-col gap-6 p-6">
	{#if !data}
		<p class="text-sm opacity-70">Only owners and admins can change where media are processed.</p>
	{:else}
		{#if !data.remoteWorkersEnabled}
			<div role="status" class="alert alert-soft text-sm alert-warning">
				This server has remote workers switched off: it processes every upload itself.
			</div>
		{/if}

		<fieldset class="fieldset max-w-2xl rounded-box border border-base-300 bg-base-100 p-4">
			<legend class="fieldset-legend">Review versions on the editor's machine</legend>
			<p class="text-sm opacity-70">
				The editor plugins and PostPin Desktop can encode the review versions themselves while they
				upload, which is much faster than waiting for the server.
			</p>
			{#if data.serverTranscodeMode === "server"}
				<p class="text-sm text-warning">
					This server always encodes them itself, whatever is chosen here.
				</p>
			{/if}
			<select
				class="select mt-2 w-full max-w-md select-sm"
				disabled={saving}
				value={data.clientTranscode}
				onchange={(e) =>
					save({
						clientTranscode: e.currentTarget.value as "ALLOWED" | "DISABLED" | "REQUIRED",
					})}
			>
				<option value="ALLOWED"
					>Encode on the editor's machine, the server takes over if that fails</option
				>
				<option value="REQUIRED"
					>Always encode on the editor's machine, editors can't hand it to the server</option
				>
				<option value="DISABLED">Always encode on the server</option>
			</select>
			{#if data.clientTranscode === "REQUIRED"}
				<p class="text-xs opacity-60">
					If the encoding on a machine fails anyway, the server takes over, so no upload is lost.
					Uploads from the browser are always encoded by the server.
				</p>
			{/if}
		</fieldset>

		<fieldset class="fieldset max-w-2xl rounded-box border border-base-300 bg-base-100 p-4">
			<legend class="fieldset-legend">PostPin Desktop as a worker</legend>
			<label class="label cursor-pointer gap-3 text-sm whitespace-normal">
				<input
					type="checkbox"
					class="toggle toggle-sm"
					disabled={saving}
					checked={data.allowDesktopWorkers}
					onchange={(e) => save({ allowDesktopWorkers: e.currentTarget.checked })}
				/>
				Members may let their PostPin Desktop process this organization's uploads
			</label>
			<p class="text-xs opacity-60">
				Each member turns it on in PostPin Desktop. Their machine only gets the media they can see
				themselves.
			</p>
		</fieldset>
		{#if problem}<p class="text-sm text-error">{problem}</p>{/if}

		{#if data.instanceWorkersOnline > 0}
			<p class="text-sm opacity-70">
				The server has {data.instanceWorkersOnline} worker{data.instanceWorkersOnline === 1
					? ""
					: "s"} of its own online too.
			</p>
		{/if}

		<WorkersPanel
			keys={data.keys}
			workers={data.workers}
			serverUrl={data.serverUrl}
			scope="organization"
			createKey={(name) => createOrganizationWorkerKey({ slug, name })}
			deleteKey={(id) => deleteOrganizationWorkerKey({ slug, id })}
		/>
	{/if}
</div>
