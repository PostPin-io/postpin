<script lang="ts" module>
	/** see WorkerDiagnostics in @postpin-io/shared/processing */
	export interface WorkerDiagnostics {
		runtime: "docker" | "program" | "desktop";
		os: string;
		arch: string;
		cpu: string;
		cores: number;
		memory: number;
		ffmpeg: string;
		gpus: string[];
		hardware: { encoder: string; device?: string; works: boolean; error?: string }[];
	}

	const ENCODERS: Record<string, string> = {
		libx264: "x264 (CPU)",
		h264_nvenc: "NVENC (NVIDIA GPU)",
		h264_amf: "AMF (AMD GPU)",
		h264_qsv: "Quick Sync (Intel GPU)",
		h264_vaapi: "VAAPI (AMD or Intel GPU)",
		h264_videotoolbox: "VideoToolbox (Apple)",
	};
	export const encoderLabel = (encoder: string | undefined) =>
		encoder ? (ENCODERS[encoder] ?? encoder) : "–";

	const RUNTIMES: Record<WorkerDiagnostics["runtime"], string> = {
		docker: "Docker image",
		program: "postpin-worker program",
		desktop: "PostPin Desktop",
	};
	export const runtimeLabel = (d: WorkerDiagnostics | null) => (d ? RUNTIMES[d.runtime] : null);

	/** It tried a hardware encoder and none worked: it encodes on the CPU, likely not as meant */
	export const hardwareFailed = (encoders: string[], d: WorkerDiagnostics | null) =>
		encoders[0] === "libx264" && !!d?.hardware.some((a) => !a.works);
</script>

<script lang="ts">
	interface Props {
		worker: {
			name: string;
			platform: string;
			version: string;
			encoders: string[];
			concurrency: number;
			diagnostics: WorkerDiagnostics | null;
		};
		onclose(): void;
	}

	let { worker, onclose }: Props = $props();
	let dialog: HTMLDialogElement | null = $state(null);

	$effect(() => {
		dialog?.showModal();
	});

	const d = $derived(worker.diagnostics);
	const gigabytes = (bytes: number) => `${Math.round(bytes / 1024 ** 3)} GB`;
</script>

<dialog class="modal" bind:this={dialog} {onclose}>
	<div class="modal-box max-w-2xl">
		<h3 class="text-lg font-bold">{worker.name}</h3>
		<dl class="mt-4 grid grid-cols-[max-content_1fr] gap-x-6 gap-y-2 text-sm">
			<dt class="opacity-60">Encodes with</dt>
			<dd>
				{encoderLabel(worker.encoders[0])}
				{#if worker.encoders.length > 1}
					<span class="opacity-60">{`, can also use ${worker.encoders.slice(1).join(", ")}`}</span>
				{/if}
			</dd>
			<dt class="opacity-60">At once</dt>
			<dd>{worker.concurrency} {worker.concurrency === 1 ? "upload" : "uploads"}</dd>
			<dt class="opacity-60">Version</dt>
			<dd>{worker.version} <span class="opacity-60">({worker.platform})</span></dd>
			{#if d}
				<dt class="opacity-60">Runs as</dt>
				<dd>{runtimeLabel(d)}</dd>
				<dt class="opacity-60">System</dt>
				<dd>{d.os} <span class="opacity-60">({d.arch})</span></dd>
				<dt class="opacity-60">CPU</dt>
				<dd>{d.cpu}, {d.cores} cores, {gigabytes(d.memory)} memory</dd>
				<dt class="opacity-60">ffmpeg</dt>
				<dd>{d.ffmpeg}</dd>
				<dt class="opacity-60">Graphics</dt>
				<dd>
					{#if d.gpus.length === 0}
						<span class="opacity-60">none found</span>
					{:else}
						{#each d.gpus as gpu (gpu)}<div>{gpu}</div>{/each}
					{/if}
				</dd>
				<dt class="opacity-60">Hardware encoders</dt>
				<dd class="space-y-1">
					{#if d.hardware.length === 0}
						<span class="opacity-60">none to try on this platform</span>
					{/if}
					{#each d.hardware as attempt, i (i)}
						<div>
							<span class={attempt.works ? "text-success" : "text-error"}
								>{attempt.works ? "✓" : "✗"}</span
							>
							{encoderLabel(attempt.encoder)}{#if attempt.device}<span class="opacity-60"
									>{` on ${attempt.device}`}</span
								>{/if}
							{#if attempt.error}
								<div class="font-mono text-xs break-all opacity-70">{attempt.error}</div>
							{/if}
						</div>
					{/each}
				</dd>
			{/if}
		</dl>
		{#if !d}
			<p class="mt-4 text-sm opacity-60">
				This worker's version doesn't send details about its machine yet.
			</p>
		{/if}
		<div class="modal-action">
			<button class="btn" onclick={() => dialog?.close()}>Close</button>
		</div>
	</div>
	<form method="dialog" class="modal-backdrop"><button>close</button></form>
</dialog>
