<script lang="ts">
	import { theme } from "#lib/theme.svelte.ts";
	import { THEME_OPTIONS } from "./theme-options.ts";

	const current = $derived(
		THEME_OPTIONS.find((option) => option.value === theme.preference) ?? THEME_OPTIONS[0],
	);

	function choose(event: MouseEvent, value: (typeof THEME_OPTIONS)[number]["value"]) {
		theme.set(value);
		// daisyUI's dropdown stays open while it has focus
		(event.currentTarget as HTMLElement).blur();
	}
</script>

<!-- For headers without an account menu (share links): its icon shows the current choice -->
<div class="dropdown dropdown-end">
	<div
		tabindex="0"
		role="button"
		class="btn btn-square btn-ghost btn-sm"
		aria-label="Theme: {current.label}"
		title="Theme: {current.label}"
	>
		<current.icon size={16} />
	</div>
	<!-- Normal text in the menu, also when the header lies over the picture with light text -->
	<ul
		tabindex="-1"
		class="menu dropdown-content z-10 mt-2 w-36 rounded-box bg-base-100 p-2 text-base-content shadow [text-shadow:none]"
	>
		{#each THEME_OPTIONS as { value, label, icon: Icon } (value)}
			<li>
				<button
					type="button"
					class:menu-active={theme.preference === value}
					aria-pressed={theme.preference === value}
					onclick={(event) => choose(event, value)}
				>
					<Icon class="size-4" />
					{label}
				</button>
			</li>
		{/each}
	</ul>
</div>
