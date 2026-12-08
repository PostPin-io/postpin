<script lang="ts">
	import Trash from "@lucide/svelte/icons/trash";
	import { deleteResponse } from "./markers.remote";
	import { useShare } from "../share-context.ts";

	interface Props {
		responseId: string;
		/** Read by guests: deleting it doesn't take back what they may have read already */
		visibleToGuests: boolean;
		size?: number;
	}
	let { responseId, visibleToGuests, size = 12 }: Props = $props();

	const getShare = useShare();
	const share = $derived(getShare());
	let deleting = $state(false);

	// No undo for responses, so it asks first
	async function remove() {
		if (deleting) return;
		const question =
			visibleToGuests && !share
				? "Delete this response? Guests may have read it already."
				: "Delete this response?";
		if (!confirm(question)) return;
		deleting = true;
		try {
			await deleteResponse({ id: responseId, shareToken: share?.token });
		} catch (e) {
			alert(`Could not delete the response: ${(e as Error).message}`);
		} finally {
			deleting = false;
		}
	}
</script>

<button
	type="button"
	class="btn btn-square shrink-0 btn-ghost text-base-content/50 btn-xs hover:text-error"
	title="Delete response"
	aria-label="Delete response"
	disabled={deleting}
	onclick={(e) => {
		e.stopPropagation();
		void remove();
	}}
>
	<Trash {size} />
</button>
