<script lang="ts">
	import type { ProjectWithTimelines, Timeline } from "@postpin-io/api-client-ts";
	import type { Client } from "@postpin-io/api-client-ts/client";
	import {
		CUT_LEVEL_LABELS,
		DEFAULT_CUT_LEVEL,
		type CutLevel,
	} from "@postpin-io/shared/logic/web-upload";
	import UploadIcon from "@lucide/svelte/icons/upload";
	import X from "@lucide/svelte/icons/x";
	import Play from "@lucide/svelte/icons/play";
	import ExternalLink from "@lucide/svelte/icons/external-link";
	import { onMount } from "svelte";
	import type { FileSource, UploadProgress, UploadRequest } from "../bridge";
	import { errorMessage } from "../errors";
	import { cancelFileUpload, newFileUpload, runFileUpload, type FileUpload } from "../fileUpload";
	import { getBridges } from "./context";
	import DestinationSelectionModal from "./DestinationSelectionModal.svelte";
	import { formatMegabytes } from "./format";

	interface Props {
		client: Client;
		serverUrl: string;
		source: FileSource;
		projects: ProjectWithTimelines[];
		/** reloads the projects, e.g. before the picker opens or for a link to a new timeline */
		onBeforeChoose: () => Promise<unknown>;
		onCreateProject: (name: string, organizationId?: string) => Promise<string>;
		onCreateTimeline: (projectId: string, name: string) => Promise<string>;
		/** an upload finished or can be reviewed: the timeline's exports changed */
		onExportsChanged?: (projectId: string, timelineId: string) => void;
		/** files were dropped on the window, e.g. to show this tab */
		onDropped?: () => void;
		onReviewEncoder: (encoder: string) => void;
	}

	let {
		client,
		serverUrl,
		source,
		projects,
		onBeforeChoose,
		onCreateProject,
		onCreateTimeline,
		onExportsChanged = () => {},
		onDropped = () => {},
		onReviewEncoder,
	}: Props = $props();

	const { host } = getBridges();

	type Status = "queued" | "running" | "stopped" | "done";
	interface Item {
		upload: FileUpload;
		status: Status;
		step: string | null;
		error: string | null;
		transcode: number | null;
		progress: UploadProgress | null;
	}

	// Unfinished uploads survive a restart, per server: they continue where they stopped
	// svelte-ignore state_referenced_locally
	const storageKey = `postpin.fileUploads:${serverUrl}`;
	// svelte-ignore state_referenced_locally
	const targetKey = `postpin.fileUploadTarget:${serverUrl}`;
	const readJson = <T,>(key: string): T | null => {
		try {
			const raw = localStorage.getItem(key);
			return raw ? (JSON.parse(raw) as T) : null;
		} catch {
			return null;
		}
	};
	const writeJson = (key: string, value: unknown) => {
		try {
			localStorage.setItem(key, JSON.stringify(value));
		} catch (err) {
			console.warn("[PostPin] couldn't save the uploads:", errorMessage(err));
		}
	};

	let items = $state<Item[]>(
		(readJson<FileUpload[]>(storageKey) ?? []).map((upload) => ({
			upload,
			status: "queued",
			step: null,
			error: null,
			transcode: null,
			progress: null,
		})),
	);
	function persist() {
		writeJson(
			storageKey,
			items.filter((i) => i.status !== "done").map((i) => $state.snapshot(i.upload)),
		);
	}

	let cutLevel = $state<CutLevel>(
		readJson<{ cutLevel?: CutLevel }>(targetKey)?.cutLevel ?? DEFAULT_CUT_LEVEL,
	);
	let target = $state<{ projectId: string; timelineId: string } | null>(
		readJson<{ projectId: string; timelineId: string }>(targetKey),
	);
	const location = $derived.by(() => {
		if (!target) return null;
		const project = projects.find((p) => p.id === target!.projectId);
		const timeline = project?.timelines.find((t: Timeline) => t.id === target!.timelineId);
		return project && timeline ? { project, timeline } : null;
	});
	function saveTarget() {
		writeJson(targetKey, { ...target, cutLevel });
	}

	// One upload at a time: they share the connection, and the first one can be reviewed sooner
	let running = false;
	async function next() {
		if (running) return;
		const item = items.find((i) => i.status === "queued");
		if (!item) return;
		running = true;
		item.status = "running";
		item.error = null;
		try {
			const { exportId } = await runFileUpload($state.snapshot(item.upload), {
				host,
				client,
				save: (upload) => {
					item.upload = upload;
					persist();
				},
				onStep: (step) => (item.step = step),
				onReviewEncoder,
				onTranscodeProgress: (fraction) => (item.transcode = fraction),
				onUploadProgress: (progress) => (item.progress = progress),
				onReviewable: () => onExportsChanged(item.upload.projectId, item.upload.timelineId),
			});
			item.status = "done";
			item.step = null;
			onExportsChanged(item.upload.projectId, item.upload.timelineId);
			void exportId;
		} catch (err) {
			item.status = "stopped";
			item.error = errorMessage(err);
		} finally {
			running = false;
			persist();
		}
		void next();
	}
	onMount(() => {
		void next();
		return source.onUploadRequest(handleRequest);
	});

	async function add(paths: string[]) {
		if (!target || paths.length === 0) return;
		const { projectId, timelineId } = target;
		for (const filePath of paths) {
			try {
				const fileSize = await host.getFileSize(filePath);
				items.push({
					upload: newFileUpload({ filePath, fileSize, projectId, timelineId, cutLevel }),
					status: "queued",
					step: null,
					error: null,
					transcode: null,
					progress: null,
				});
			} catch (err) {
				error = `${filePath}: ${errorMessage(err)}`;
			}
		}
		persist();
		void next();
	}

	// Dropped or picked files wait for the destination: the picker opens on the last one
	let waiting: string[] = [];
	let modal = $state<DestinationSelectionModal | null>(null);
	let error = $state<string | null>(null);
	function choose(paths: string[]) {
		if (paths.length === 0) return;
		error = null;
		waiting = paths;
		void onBeforeChoose();
		modal?.open();
	}
	function selected(projectId: string, timelineId: string) {
		target = { projectId, timelineId };
		saveTarget();
		const paths = waiting;
		waiting = [];
		void add(paths);
	}

	async function pick() {
		choose(await source.pickVideoFiles());
	}

	// A link from the web app: its timeline, then the files
	async function handleRequest(request: UploadRequest) {
		error = null;
		if (request.serverUrl && new URL(request.serverUrl).origin !== new URL(serverUrl).origin) {
			error = `The link is for ${request.serverUrl}, but PostPin is signed in to ${serverUrl}.`;
			return;
		}
		if (request.projectId && request.timelineId) {
			await onBeforeChoose();
			const before = target;
			target = { projectId: request.projectId, timelineId: request.timelineId };
			if (!location) {
				error = "The link's timeline wasn't found. Is it in another organization?";
				target = before;
				return;
			}
			saveTarget();
			void add(await source.pickVideoFiles());
		} else {
			await pick();
		}
	}

	// The whole window takes the drop: Electron would open a file dropped anywhere else in place
	// of the app
	let dragging = $state(false);
	function dragOver(event: DragEvent) {
		if (!event.dataTransfer?.types.includes("Files")) return;
		event.preventDefault();
		dragging = true;
	}
	function drop(event: DragEvent) {
		if (!event.dataTransfer?.types.includes("Files")) return;
		event.preventDefault();
		dragging = false;
		const files = [...(event.dataTransfer?.files ?? [])];
		onDropped();
		choose(files.map((file) => source.pathOf(file)).filter(Boolean));
	}

	function resume(item: Item) {
		item.status = "queued";
		void next();
	}
	async function cancel(item: Item) {
		if (item.status === "running") return;
		items.splice(items.indexOf(item), 1);
		persist();
		await cancelFileUpload($state.snapshot(item.upload), { host, client }).catch(() => {});
	}
	function clearDone() {
		items = items.filter((i) => i.status !== "done");
	}

	const reviewUrl = (u: FileUpload) =>
		`/projects/${u.projectId}/timelines/${u.timelineId}/exports/${u.exportId}`;
	const percent = (p: UploadProgress | null) =>
		p && p.totalBytes > 0 ? Math.floor((p.uploadedBytes / p.totalBytes) * 100) : 0;
</script>

<svelte:window
	ondragover={dragOver}
	ondragleave={(e) => {
		// left the window, not just moved between its elements
		if (!e.relatedTarget) dragging = false;
	}}
	ondrop={drop}
/>

<section class="flex flex-col gap-3 p-4">
	<div class="flex flex-wrap items-center gap-2">
		<p class="flex-1 text-sm text-base-content/60">Video files, without your editing app.</p>
		<label class="flex items-center gap-2 text-xs text-base-content/60">
			Cuts
			<select class="select select-xs w-auto" bind:value={cutLevel} onchange={saveTarget}>
				{#each Object.entries(CUT_LEVEL_LABELS) as [level, label] (level)}
					<option value={level}>{label}</option>
				{/each}
			</select>
		</label>
	</div>

	<!-- the whole box takes the drop -->
	<button
		type="button"
		class={[
			"flex cursor-pointer flex-col items-center gap-1 rounded-box border-2 border-dashed p-6 text-sm",
			dragging ? "border-primary bg-primary/10" : "border-base-content/30",
		]}
		onclick={pick}
	>
		<UploadIcon size={20} class="text-base-content/60" />
		<span>Drop video files on the window, or click to choose</span>
		<span class="text-xs text-base-content/60">
			{location
				? `Last uploaded to ${location.project.name} › ${location.timeline.name}`
				: "You choose the timeline next"}
		</span>
	</button>

	{#if error}
		<div role="alert" class="alert alert-error text-sm">{error}</div>
	{/if}

	{#if items.length > 0}
		<ul class="flex flex-col gap-2">
			{#each items as item (item.upload.id)}
				<li class="flex flex-col gap-1 rounded-box bg-base-200 p-2 text-sm">
					<div class="flex items-center gap-2">
						<span class="min-w-0 flex-1 truncate" title={item.upload.filePath}>
							{item.upload.fileName}
						</span>
						<span class="text-xs text-base-content/60 tabular-nums">
							{formatMegabytes(item.upload.fileSize)}
						</span>
						{#if item.upload.reviewable || item.status === "done"}
							<button
								type="button"
								class="btn btn-ghost btn-xs"
								title="Open the export in the browser"
								onclick={() => host.openInBrowser(reviewUrl(item.upload))}
							>
								<ExternalLink size={12} /> Review
							</button>
						{/if}
						{#if item.status === "stopped"}
							<button
								type="button"
								class="btn btn-ghost btn-xs"
								title="Continue where it stopped"
								onclick={() => resume(item)}
							>
								<Play size={12} /> Continue
							</button>
						{/if}
						{#if item.status !== "running" && item.status !== "done"}
							<button
								type="button"
								class="btn btn-ghost btn-xs"
								title="Cancel the upload"
								aria-label="Cancel the upload"
								onclick={() => cancel(item)}
							>
								<X size={12} />
							</button>
						{/if}
					</div>
					{#if item.status === "running"}
						{#if item.transcode !== null && item.transcode < 1 && !item.progress}
							<progress class="progress progress-primary" value={item.transcode} max="1"></progress>
						{:else}
							<progress class="progress progress-primary" value={percent(item.progress)} max="100"
							></progress>
						{/if}
						{#if item.step}
							<span class="text-xs text-base-content/60">{item.step}</span>
						{/if}
					{:else if item.status === "queued"}
						<span class="text-xs text-base-content/60">Waiting…</span>
					{:else if item.status === "done"}
						<span class="text-xs text-success">Uploaded, PostPin is processing it.</span>
					{:else if item.error}
						<span class="text-xs text-error">{item.error}</span>
					{/if}
				</li>
			{/each}
		</ul>
		{#if items.some((i) => i.status === "done")}
			<button type="button" class="btn btn-ghost btn-xs self-end" onclick={clearDone}>
				Clear finished
			</button>
		{/if}
	{/if}
</section>

<DestinationSelectionModal
	bind:this={modal}
	{projects}
	mode="timeline"
	selectedProjectId={location?.project.id}
	selectedTimelineId={location?.timeline.id}
	onSelect={selected}
	{onCreateProject}
	{onCreateTimeline}
/>
