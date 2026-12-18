<script lang="ts">
	import { onMount, type Snippet } from "svelte";
	import X from "@lucide/svelte/icons/x";

	let { children, onClose }: { children: Snippet; onClose: () => void } = $props();
	let dialog: HTMLDialogElement;

	onMount(() => dialog.showModal());
</script>

<dialog bind:this={dialog} class="modal" aria-labelledby="settings-title" onclose={onClose}>
	<div class="modal-box flex max-w-md flex-col gap-4 text-sm">
		<div class="flex items-center justify-between gap-2">
			<h2 id="settings-title" class="text-lg font-bold">Settings</h2>
			<button
				type="button"
				class="btn btn-ghost btn-sm btn-square"
				aria-label="Close"
				onclick={() => dialog.close()}
			>
				<X size={16} />
			</button>
		</div>
		<div class="min-h-0 divide-y divide-base-content/10 overflow-y-auto">
			{@render children()}
		</div>
		<form method="dialog" class="flex justify-end">
			<button class="btn btn-sm">Done</button>
		</form>
	</div>
	<form method="dialog" class="modal-backdrop"><button>close</button></form>
</dialog>
