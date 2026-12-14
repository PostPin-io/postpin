<script lang="ts">
	// The button on a project, timeline or export card that opens its access list: the first few
	// people with access, overlapping, then "+N" for the rest. docs/plans/access-list.md
	import Mail from "@lucide/svelte/icons/mail";
	import Avatar from "#lib/components/user/Avatar.svelte";
	import type { AccessPreview } from "#lib/access.ts";

	interface Props {
		preview: AccessPreview;
		/** Opens the access list */
		onclick: () => void;
		class?: string;
	}
	let { preview, onclick, class: className = "" }: Props = $props();

	const rest = $derived(preview.count - preview.people.length);
	const label = $derived.by(() => {
		const names = preview.people.map((p) => p.name);
		if (rest > 0) return `${names.join(", ")} and ${rest} more have access`;
		if (names.length > 1) return `${names.slice(0, -1).join(", ")} and ${names.at(-1)} have access`;
		return names.length ? `${names[0]} has access` : "Nobody has access yet";
	});
</script>

<!-- Each face in a ring of the background, so the one on top stands apart from the one below -->
<button
	type="button"
	class="btn h-auto min-h-0 rounded-full btn-ghost p-1 {className}"
	title="{label}. Show who has access"
	aria-label="{label}. Show who has access"
	{onclick}
>
	<span class="flex items-center -space-x-1.5">
		{#each preview.people as p (p.key)}
			<span class="flex rounded-full ring-2 ring-base-100">
				{#if p.pending}
					<span class="grid size-6 place-items-center rounded-full bg-base-300">
						<Mail class="size-3.5 text-base-content/60" />
					</span>
				{:else}
					<Avatar image={p.image} name={p.name} hue={p.hue} size="xl" />
				{/if}
			</span>
		{/each}
		{#if rest > 0}
			<span
				class="grid h-6 min-w-6 place-items-center rounded-full bg-base-300 px-1 text-[10px] leading-none font-semibold text-base-content/70 ring-2 ring-base-100"
				>+{rest}</span
			>
		{/if}
	</span>
</button>
