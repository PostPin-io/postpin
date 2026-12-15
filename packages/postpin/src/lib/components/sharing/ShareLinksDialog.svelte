<script lang="ts">
	// The guest share links of one export. Separate from the access list of projects and
	// timelines: guests see single exports without an account.
	import X from "@lucide/svelte/icons/x";
	import { getSharingTarget } from "./sharing.remote";
	import ShareLinks from "./share-links/ShareLinks.svelte";

	type Target = { projectId: string; timelineId: string; exportId: string };

	let dialog: HTMLDialogElement | null = null;
	let target = $state<Target | undefined>();

	export function open(next: Target) {
		target = next;
		dialog?.showModal();
	}

	const info = $derived(target ? getSharingTarget(target) : undefined);
</script>

<!-- Phones: a sheet from the bottom that fits the visible viewport (dvh, not vh: iOS counts the address bar into vh) -->
<dialog
	class="modal modal-bottom sm:modal-middle"
	bind:this={dialog}
	onclose={() => (target = undefined)}
>
	<div class="modal-box max-h-[90dvh] pt-0 sm:min-h-[32rem] sm:max-w-3xl">
		<!-- Sticky so the close button stays reachable while scrolling long content -->
		<div class="sticky top-0 z-10 -mx-6 flex items-start gap-2 bg-base-100 px-6 pt-6 pb-2">
			<div class="min-w-0 flex-1">
				<h3 class="text-lg font-bold break-words">
					Share link{#if info?.current}
						for {info.current.name}{/if}
				</h3>
				<p class="text-sm text-base-content/60">For external feedback, no account needed.</p>
			</div>
			<button
				type="button"
				class="btn btn-square btn-ghost btn-sm"
				title="Close"
				aria-label="Close"
				onclick={() => dialog?.close()}
			>
				<X size={16} />
			</button>
		</div>

		{#if info?.error}
			<p class="mt-2 text-sm text-error">Could not load this export.</p>
		{:else if info?.current}
			<ShareLinks exportId={info.current.id} onscreening={() => dialog?.close()} />
		{:else if target}
			<span class="loading mt-2 loading-spinner"></span>
		{/if}
	</div>
	<!-- The button is needed: tapping the backdrop submits this form, which closes the dialog -->
	<form method="dialog" class="modal-backdrop"><button>close</button></form>
</dialog>
