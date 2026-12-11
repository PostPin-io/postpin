<script lang="ts">
	// PostPin Desktop as a worker: the title bar button shows what it does, its dialog turns it on
	// per organization and sets the upload limit. A dialog, not a dropdown: the fields are disabled
	// while a change saves, which takes the focus away and would close a dropdown.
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
	let dialog: HTMLDialogElement | null = null;

	function open() {
		dialog?.showModal();
		void loadOrganizations();
	}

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
	const active = $derived(status?.state === "running" && status.media > 0);
</script>

<button
	type="button"
	class={[
		"btn btn-link btn-sm [-webkit-app-region:no-drag] [app-region:no-drag]",
		status?.enabled ? "text-primary" : "text-base-content/60",
	]}
	title={`Process uploads on this machine: ${label}`}
	aria-label="Process uploads on this machine"
	onclick={open}
>
	<svg
		xmlns="http://www.w3.org/2000/svg"
		width="14"
		height="14"
		viewBox="0 0 24 24"
		fill="none"
		stroke="currentColor"
		stroke-width="2"
		stroke-linecap="round"
		stroke-linejoin="round"
		class={[active && "animate-pulse"]}
		aria-hidden="true"
	>
		<rect width="16" height="16" x="4" y="4" rx="2" />
		<rect width="6" height="6" x="9" y="9" rx="1" />
		<path d="M15 2v2M15 20v2M2 15h2M2 9h2M20 15h2M20 9h2M9 2v2M9 20v2" />
	</svg>
</button>

<!-- in the title bar's drag region, which would swallow the clicks -->
<dialog bind:this={dialog} class="modal [-webkit-app-region:no-drag] [app-region:no-drag]">
	<div class="modal-box w-96 max-w-[calc(100vw-2rem)] text-sm">
		<label class="flex cursor-pointer items-center justify-between gap-3">
			<span class="font-medium">Process uploads on this machine</span>
			<input
				type="checkbox"
				class="toggle toggle-sm toggle-primary"
				checked={status?.enabled ?? false}
				disabled={saving || !organizations}
				onchange={(e) => save({ enabled: e.currentTarget.checked })}
			/>
		</label>
		<p class="mt-1 text-xs text-base-content/60">
			Encodes the review versions of your organizations' uploads here instead of on the server, one
			at a time{status?.encoder && status.encoder !== "libx264" ? ", with the graphics chip" : ""}.
		</p>

		{#if status?.enabled}
			<p
				class="mt-3 text-xs"
				class:text-warning={status.state === "error" || status.state === "incompatible"}
			>
				{label}{status.problem && status.state === "error" ? `: ${status.problem}` : ""}
			</p>
		{/if}

		<div class="mt-4 flex flex-col gap-2">
			<span class="text-xs text-base-content/60">For</span>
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
							disabled={saving || !org.allowed}
							onchange={(e) => toggleOrganization(org.id, e.currentTarget.checked)}
						/>
						<span class:opacity-50={!org.allowed}>{org.name}</span>
					</label>
				{/each}
			{/if}
		</div>

		<div class="mt-4 flex items-center justify-between gap-3">
			<span class="text-xs text-base-content/60">Upload limit</span>
			<select
				class="select select-xs w-32"
				disabled={saving || !status}
				value={status?.uploadLimitMbit ?? 0}
				onchange={(e) => save({ uploadLimitMbit: Number(e.currentTarget.value) })}
			>
				{#each LIMITS as limit (limit)}
					<option value={limit}>{limit === 0 ? "None" : `${limit} Mbit/s`}</option>
				{/each}
			</select>
		</div>
		<label class="mt-2 flex cursor-pointer items-center justify-between gap-3">
			<span class="text-xs text-base-content/60">Pause on battery</span>
			<input
				type="checkbox"
				class="checkbox checkbox-xs"
				checked={status?.pauseOnBattery ?? true}
				disabled={saving || !status}
				onchange={(e) => save({ pauseOnBattery: e.currentTarget.checked })}
			/>
		</label>

		{#if problem}<p class="mt-3 text-xs text-error">{problem}</p>{/if}

		<div class="modal-action">
			<form method="dialog"><button class="btn btn-sm">Done</button></form>
		</div>
	</div>
	<form method="dialog" class="modal-backdrop"><button>close</button></form>
</dialog>
