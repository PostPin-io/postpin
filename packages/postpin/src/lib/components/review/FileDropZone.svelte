<script lang="ts">
	// The field the review's imports take a file in: dropped on it, or chosen with a click. Like the
	// upload form: dashed and faded, solid while dragging.
	import FileUp from "@lucide/svelte/icons/file-up";

	let {
		label,
		accept,
		busy = false,
		onfile,
		ondropped,
	}: {
		label: string;
		accept: string;
		/** Shows "Importing…" and takes nothing meanwhile */
		busy?: boolean;
		onfile: (file: File) => unknown;
		/** A drop: read it in the event itself, the browser empties the data right after */
		ondropped: (data: DataTransfer | null) => unknown;
	} = $props();

	let input: HTMLInputElement | null = $state(null);
	let dragging = $state(false);
</script>

<button
	type="button"
	class="flex w-full flex-col items-center justify-center gap-1.5 rounded-box border-2 px-3 py-5 text-center text-xs transition-colors hover:border-base-content/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary
		{dragging
		? 'border-base-content/50 bg-base-200/50'
		: 'border-dashed border-base-content/30 text-base-content/50'}"
	disabled={busy}
	onclick={() => input?.click()}
	ondragenter={(e) => {
		e.preventDefault();
		dragging = true;
	}}
	ondragover={(e) => e.preventDefault()}
	ondragleave={() => (dragging = false)}
	ondrop={async (e) => {
		e.preventDefault();
		dragging = false;
		await ondropped(e.dataTransfer);
	}}
>
	{#if busy}
		<span class="loading loading-md loading-spinner"></span>
		<span class="font-medium">Importing…</span>
	{:else}
		<FileUp size={22} />
		<span class="font-medium">{label}</span>
	{/if}
</button>
<input
	bind:this={input}
	type="file"
	class="hidden"
	{accept}
	onchange={async (e) => {
		const file = e.currentTarget.files?.[0];
		e.currentTarget.value = "";
		if (file) await onfile(file);
	}}
/>
