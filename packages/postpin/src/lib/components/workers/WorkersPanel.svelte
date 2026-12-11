<script lang="ts">
	import Info from "@lucide/svelte/icons/info";
	import Plus from "@lucide/svelte/icons/plus";
	import TriangleAlert from "@lucide/svelte/icons/triangle-alert";
	import WorkerDetails, {
		encoderLabel,
		hardwareFailed,
		runtimeLabel,
		type WorkerDiagnostics,
	} from "./WorkerDetails.svelte";
	/** see listWorkers() in #lib/server/workers.ts */
	interface WorkerListEntry {
		id: string;
		name: string;
		kind: "key" | "desktop";
		keyName: string | null;
		userName: string | null;
		version: string;
		platform: string;
		encoders: string[];
		concurrency: number;
		diagnostics: WorkerDiagnostics | null;
		online: boolean;
		paused: boolean;
		compatible: boolean;
		lastSeenAt: Date;
		tasks: number;
		/** null: every organization (an instance key) */
		organizations: string[] | null;
	}

	interface WorkerKeyEntry {
		id: string;
		name: string;
		prefix: string;
		createdAt: Date;
		lastUsedAt: Date | null;
		createdBy: { name: string } | null;
		_count: { workers: number };
	}

	interface Props {
		keys: WorkerKeyEntry[];
		workers: WorkerListEntry[];
		/** the server's address, for POSTPIN_URL */
		serverUrl: string;
		/** what a key's workers process, for the explanations */
		scope: "instance" | "organization";
		createKey(name: string): Promise<{ id: string; secret: string }>;
		deleteKey(id: string): Promise<void>;
	}

	let { keys, workers, serverUrl, scope, createKey, deleteKey }: Props = $props();

	let name = $state("");
	let creating = $state(false);
	let problem = $state<string | null>(null);
	/** the add-key modal; it shows the new key once created */
	let addDialog: HTMLDialogElement | null = $state(null);
	let createProblem = $state<string | null>(null);
	/** shown once, right after creating it */
	let created = $state<{ name: string; secret: string } | null>(null);
	let copied = $state<string | null>(null);
	/** the worker whose details are open */
	let details = $state<WorkerListEntry | null>(null);

	const message = (e: unknown) =>
		(e as { body?: { message?: string } }).body?.message ?? (e as Error).message;

	function openAdd() {
		name = "";
		created = null;
		createProblem = null;
		addDialog?.showModal();
	}

	async function onCreate(event: SubmitEvent) {
		event.preventDefault();
		creating = true;
		createProblem = null;
		try {
			const key = await createKey(name.trim());
			created = { name: name.trim(), secret: key.secret };
			name = "";
		} catch (e) {
			createProblem = message(e);
		} finally {
			creating = false;
		}
	}

	async function onDelete(key: WorkerKeyEntry) {
		const workersNote =
			key._count.workers > 0
				? ` Its ${key._count.workers} ${key._count.workers === 1 ? "worker stops" : "workers stop"} getting work; the server processes what they hold.`
				: "";
		if (!confirm(`Delete the worker key "${key.name}"?${workersNote}`)) return;
		try {
			await deleteKey(key.id);
		} catch (e) {
			problem = message(e);
		}
	}

	// one string: text split around an {#if} loses the space between the sentences
	const keysInfo = $derived(
		(scope === "instance"
			? "Workers with an instance key process the media of every organization on this server, after an organization's own workers had their chance."
			: "Workers with one of these keys process this organization's media on your own machines, e.g. a render box in the office. They get its media before the server's workers do.") +
			" A worker runs as a Docker container or as the postpin-worker program.",
	);

	const dockerCommand = (secret: string) =>
		`docker run -d --name postpin-worker --restart unless-stopped \\\n` +
		`  -e POSTPIN_URL=${serverUrl} \\\n` +
		`  -e POSTPIN_WORKER_KEY=${secret} \\\n` +
		`  ghcr.io/postpin-io/postpin-worker:latest`;
	const binaryCommand = (secret: string) => `postpin-worker --url ${serverUrl} --key ${secret}`;

	async function copy(id: string, text: string) {
		try {
			await navigator.clipboard.writeText(text);
			copied = id;
			setTimeout(() => (copied = null), 2000);
		} catch {
			// no clipboard access (insecure origin): the text is selectable
		}
	}

	const date = (d: Date | null) =>
		d
			? new Date(d).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })
			: "never";

	function status(w: WorkerListEntry) {
		if (!w.compatible) return { label: "Update needed", class: "badge-warning" };
		if (!w.online) return { label: "Offline", class: "badge-ghost" };
		if (w.paused) return { label: "Paused", class: "badge-info" };
		return w.tasks > 0
			? { label: `Working on ${w.tasks}`, class: "badge-success" }
			: { label: "Idle", class: "badge-success badge-soft" };
	}
</script>

<section class="space-y-3">
	<div class="flex items-center justify-between gap-3">
		<h2 class="flex items-center gap-1.5 text-lg font-semibold">
			Worker keys
			<span class="tooltip tooltip-bottom font-normal" data-tip={keysInfo}>
				<Info size={14} class="cursor-help text-base-content/60" />
			</span>
		</h2>
		<button class="btn btn-primary btn-sm" onclick={openAdd}>
			<Plus size={16} />
			Add worker key
		</button>
	</div>

	{#if keys.length > 0}
		<div class="overflow-x-auto">
			<table class="table">
				<thead>
					<tr>
						<th>Name</th>
						<th>Key</th>
						<th>Workers</th>
						<th>Last used</th>
						<th>Created</th>
						<th></th>
					</tr>
				</thead>
				<tbody>
					{#each keys as key (key.id)}
						<tr>
							<td>{key.name}</td>
							<td class="font-mono text-xs">{key.prefix}…</td>
							<td>{key._count.workers}</td>
							<td>{date(key.lastUsedAt)}</td>
							<td>
								<!-- the space as an expression: Svelte trims it at the start of the span -->
								{date(key.createdAt)}{#if key.createdBy}<span class="opacity-60"
										>{` by ${key.createdBy.name}`}</span
									>{/if}
							</td>
							<td class="text-right">
								<button class="btn btn-ghost text-error btn-sm" onclick={() => onDelete(key)}>
									Delete
								</button>
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	{:else}
		<p class="text-sm opacity-60">No worker keys yet.</p>
	{/if}
	{#if problem}<p class="text-sm text-error">{problem}</p>{/if}
</section>

<dialog class="modal" bind:this={addDialog} onclose={() => (created = null)}>
	<div class="modal-box max-w-2xl">
		{#if !created}
			<h3 class="text-lg font-bold">Add worker key</h3>
			<form class="mt-4 space-y-3" onsubmit={onCreate}>
				<label class="block">
					<span class="mb-1 block text-sm">Name</span>
					<input
						class="input w-full"
						placeholder="e.g. Render box"
						maxlength="100"
						required
						bind:value={name}
					/>
				</label>
				{#if createProblem}<p class="text-sm text-error">{createProblem}</p>{/if}
				<div class="modal-action">
					<button type="button" class="btn" onclick={() => addDialog?.close()}>Cancel</button>
					<button class="btn btn-primary" disabled={creating || !name.trim()}>
						Create key
						{#if creating}<span class="loading loading-xs loading-spinner"></span>{/if}
					</button>
				</div>
			</form>
		{:else}
			<h3 class="text-lg font-bold">Worker key "{created.name}"</h3>
			<div role="status" class="mt-4 space-y-3">
				<p class="text-sm font-semibold text-success">Copy the key now: it isn't shown again.</p>
				<div class="flex w-full items-center gap-2">
					<input class="input w-full font-mono input-sm" readonly value={created.secret} />
					<button class="btn btn-sm" onclick={() => copy("secret", created!.secret)}>
						{copied === "secret" ? "Copied" : "Copy"}
					</button>
				</div>
				<p class="text-sm">With Docker:</p>
				<div class="flex w-full items-start gap-2">
					<pre class="w-full overflow-x-auto rounded bg-base-200 p-2 text-xs">{dockerCommand(
							created.secret,
						)}</pre>
					<button class="btn btn-sm" onclick={() => copy("docker", dockerCommand(created!.secret))}>
						{copied === "docker" ? "Copied" : "Copy"}
					</button>
				</div>
				<p class="text-sm">
					Or with the <code>postpin-worker</code> program from the PostPin release (macOS, Windows, Linux),
					which uses the machine's hardware encoder:
				</p>
				<div class="flex w-full items-start gap-2">
					<pre class="w-full overflow-x-auto rounded bg-base-200 p-2 text-xs">{binaryCommand(
							created.secret,
						)}</pre>
					<button class="btn btn-sm" onclick={() => copy("binary", binaryCommand(created!.secret))}>
						{copied === "binary" ? "Copied" : "Copy"}
					</button>
				</div>
			</div>
			<div class="modal-action">
				<button class="btn btn-primary" onclick={() => addDialog?.close()}>Done</button>
			</div>
		{/if}
	</div>
</dialog>

<section class="mt-8 space-y-3">
	<h2 class="flex items-center gap-1.5 text-lg font-semibold">
		Workers
		{#if scope === "instance"}
			<span
				class="tooltip tooltip-bottom font-normal"
				data-tip="Every worker connected to this server: with an instance key, with an organization's key, and the PostPin Desktops members offer."
			>
				<Info size={14} class="cursor-help text-base-content/60" />
			</span>
		{/if}
	</h2>
	{#if workers.length === 0}
		<p class="text-sm opacity-60">No worker has connected yet.</p>
	{:else}
		<div class="overflow-x-auto">
			<table class="table">
				<thead>
					<tr>
						<th>Machine</th>
						<th>Connected with</th>
						{#if scope === "instance"}<th>For</th>{/if}
						<th>Status</th>
						<th>Encoder</th>
						<th>Version</th>
						<th>Last seen</th>
					</tr>
				</thead>
				<tbody>
					{#each workers as worker (worker.id)}
						{@const s = status(worker)}
						<tr>
							<td>
								<button
									class="link text-left link-hover"
									title="Details"
									onclick={() => (details = worker)}>{worker.name}</button
								>
								<div class="text-xs opacity-60">
									{runtimeLabel(worker.diagnostics) ?? worker.platform}
								</div>
							</td>
							<td>
								{#if worker.kind === "desktop"}
									PostPin Desktop <span class="opacity-60"
										>of {worker.userName ?? "a former member"}</span
									>
								{:else}
									{worker.keyName}
								{/if}
							</td>
							{#if scope === "instance"}
								<td class="text-xs">
									{worker.organizations === null
										? "Every organization"
										: worker.organizations.join(", ") || "–"}
								</td>
							{/if}
							<td><span class="badge badge-sm {s.class}">{s.label}</span></td>
							<td class="text-xs">
								<span class="inline-flex items-center gap-1">
									{encoderLabel(worker.encoders[0])}
									{#if hardwareFailed(worker.encoders, worker.diagnostics)}
										<button
											class="tooltip cursor-pointer"
											data-tip="Its hardware encoder didn't work, see the details"
											onclick={() => (details = worker)}
										>
											<TriangleAlert size={14} class="text-warning" />
										</button>
									{/if}
								</span>
							</td>
							<td class="text-xs">{worker.version}</td>
							<td class="text-xs">{date(worker.lastSeenAt)}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	{/if}
</section>

{#if details}
	<WorkerDetails worker={details} onclose={() => (details = null)} />
{/if}
