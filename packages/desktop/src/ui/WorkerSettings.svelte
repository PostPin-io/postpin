<script lang="ts">
	import { errorMessage } from "@postpin-io/plugin-core/errors";
	import {
		WorkerAPI,
		type IWorkerAPIRenderer,
		type WorkerOrganization,
		type WorkerStatus,
	} from "../ipc/renderer/PostPinDesktop";

	if (!WorkerAPI) throw new Error("WorkerAPI is not exposed, is the desktop preload loaded?");
	const api = WorkerAPI as IWorkerAPIRenderer;

	const LIMITS = [0, 10, 25, 50, 100, 250];
	// Electron prefixes errors from the main process, keep only the message
	const clean = (err: unknown) =>
		errorMessage(err).replace(/^Error invoking remote method '[^']*': (Error: )?/, "");

	let status = $state<WorkerStatus | null>(null);
	let organizations = $state<WorkerOrganization[] | null>(null);
	let problem = $state<string | null>(null);
	let saving = $state(false);

	void loadOrganizations();
	void api.getWorkerStatus().then((s) => (status = s));
	$effect(() =>
		api.onWorkerStatusChanged((s) => {
			status = s;
		}),
	);

	async function loadOrganizations() {
		problem = null;
		try {
			organizations = await api.getWorkerOrganizations();
		} catch (err) {
			problem = clean(err);
		}
	}

	async function save(change: {
		enabled?: boolean;
		organizationIds?: string[];
		uploadLimitMbit?: number;
		pauseOnBattery?: boolean;
	}) {
		if (!status || !organizations) return;
		saving = true;
		problem = null;
		try {
			status = await api.saveWorkerSettings({
				enabled: change.enabled ?? status.enabled,
				organizationIds:
					change.organizationIds ?? organizations.filter((o) => o.offered).map((o) => o.id),
				uploadLimitMbit: change.uploadLimitMbit ?? status.uploadLimitMbit,
				pauseOnBattery: change.pauseOnBattery ?? status.pauseOnBattery,
			});
			if (change.organizationIds) {
				const offered = new Set(change.organizationIds);
				organizations = organizations.map((o) => ({ ...o, offered: offered.has(o.id) }));
			}
		} catch (err) {
			problem = clean(err);
		} finally {
			saving = false;
		}
	}

	function toggleOrganization(id: string, on: boolean) {
		const offered = new Set(organizations!.filter((o) => o.offered).map((o) => o.id));
		if (on) offered.add(id);
		else offered.delete(id);
		void save({ organizationIds: [...offered] });
	}

	const LABELS: Record<string, string> = {
		off: "Off",
		noOrganizations: "Choose an organization to process uploads for",
		starting: "Starting…",
		running: "Waiting for uploads",
		paused: "Paused on battery",
		incompatible: "Update PostPin Desktop to keep processing",
		signedOut: "Sign in to process uploads",
		error: "Can't reach the server",
		stopping: "Stopping…",
		stopped: "Stopped",
	};
	const label = $derived.by(() => {
		if (!status) return "";
		if (status.state === "running" && status.step) {
			const percent = Math.round((status.progress ?? 0) * 100);
			return `Processing: ${status.step} ${percent} %`;
		}
		return LABELS[status.state] ?? status.state;
	});
</script>

<section aria-labelledby="worker-heading">
	<h3
		id="worker-heading"
		class="mb-3 text-xs font-semibold uppercase tracking-wide text-base-content/60"
	>
		Worker
	</h3>
	<div class="flex items-center gap-2">
		<label for="worker-enabled" class="cursor-pointer font-medium"
			>Process uploads on this machine</label
		>
		<button
			type="button"
			class="btn btn-ghost btn-xs btn-circle text-base-content/60"
			aria-label="How local processing works"
			popovertarget="worker-help"
		>
			<svg
				width="15"
				height="15"
				viewBox="0 0 24 24"
				fill="none"
				stroke="currentColor"
				stroke-width="2"
				stroke-linecap="round"
				aria-hidden="true"
			>
				<circle cx="12" cy="12" r="10" />
				<path d="M12 11v5m0-9v.1" />
			</svg>
		</button>
		<div
			id="worker-help"
			popover="auto"
			class="m-auto max-w-[min(18rem,90vw)] rounded-box bg-base-200 p-3 text-xs text-base-content shadow-lg"
		>
			This computer creates review versions for the selected organizations, one upload at a time{status?.encoder &&
			status.encoder !== "libx264"
				? ", using the graphics chip"
				: ""}.
		</div>
		<input
			id="worker-enabled"
			type="checkbox"
			class="toggle toggle-sm toggle-primary ms-auto shrink-0"
			checked={status?.enabled ?? false}
			disabled={saving || !status || !organizations}
			onchange={(e) => save({ enabled: e.currentTarget.checked })}
		/>
	</div>

	{#if status?.enabled}
		<p
			class="mt-3 text-xs"
			class:text-warning={status.state === "error" || status.state === "incompatible"}
		>
			{label}{status.problem && status.state === "error" ? `: ${status.problem}` : ""}
		</p>
	{/if}

	<div class="mt-4 flex flex-col gap-2">
		<span class="text-xs text-base-content/60">Organizations</span>
		{#if organizations === null && !problem}
			<span class="loading loading-dots loading-sm"></span>
		{:else if organizations?.length === 0}
			<span class="text-xs text-base-content/60">You don't upload to any organization.</span>
		{:else}
			{#each organizations ?? [] as org (org.id)}
				<label
					class="flex items-center gap-2"
					class:cursor-pointer={org.allowed}
					title={org.allowed ? "" : "Its admins don't let PostPin Desktop process its uploads"}
				>
					<input
						type="checkbox"
						class="checkbox checkbox-xs"
						checked={org.offered && org.allowed}
						disabled={saving || !status || !org.allowed}
						onchange={(e) => toggleOrganization(org.id, e.currentTarget.checked)}
					/>
					<span class:opacity-50={!org.allowed}>{org.name}</span>
				</label>
			{/each}
		{/if}
	</div>

	<label class="mt-4 flex items-center justify-between gap-3">
		<span class="text-xs text-base-content/60">Upload limit</span>
		<select
			class="select select-xs w-32"
			disabled={saving || !status || !organizations}
			value={status?.uploadLimitMbit ?? 0}
			onchange={(e) => save({ uploadLimitMbit: Number(e.currentTarget.value) })}
		>
			{#each LIMITS as limit (limit)}
				<option value={limit}>{limit === 0 ? "None" : `${limit} Mbit/s`}</option>
			{/each}
		</select>
	</label>
	<label class="mt-2 flex cursor-pointer items-center justify-between gap-3">
		<span class="text-xs text-base-content/60">Pause on battery</span>
		<input
			type="checkbox"
			class="checkbox checkbox-xs"
			checked={status?.pauseOnBattery ?? true}
			disabled={saving || !status || !organizations}
			onchange={(e) => save({ pauseOnBattery: e.currentTarget.checked })}
		/>
	</label>

	{#if problem}<p class="mt-3 text-xs text-error">{problem}</p>{/if}
</section>

<style>
	@supports (top: anchor(bottom)) {
		#worker-help {
			position-anchor: auto;
			inset: anchor(bottom) 0 auto;
			margin: 0.25rem auto;
			position-try-fallbacks: flip-block;
		}
	}
</style>
