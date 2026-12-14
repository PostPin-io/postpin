<script lang="ts">
	// The button on a project, timeline or export card that opens its access list: the first few
	// members with access to the whole thing, overlapping, then "+N" for the rest of them.
	// docs/plans/access-list.md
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
		return rest > 0
			? `${names.join(", ")} and ${rest} more have access`
			: names.length > 1
				? `${names.slice(0, -1).join(", ")} and ${names.at(-1)} have access`
				: names.length
					? `${names[0]} has access`
					: "Nobody has access yet";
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
				<Avatar image={p.image} name={p.name} hue={p.hue} size="xl" />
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
