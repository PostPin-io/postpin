<script lang="ts" module>
	import Monitor from "@lucide/svelte/icons/monitor";
	import Moon from "@lucide/svelte/icons/moon";
	import Sun from "@lucide/svelte/icons/sun";
	import type { ThemePreference } from "#lib/theme.svelte.ts";

	/** The choices, in the order the account menu and the share view list them */
	export const THEME_OPTIONS: { value: ThemePreference; label: string; icon: typeof Sun }[] = [
		{ value: "system", label: "System", icon: Monitor },
		{ value: "light", label: "Light", icon: Sun },
		{ value: "dark", label: "Dark", icon: Moon },
	];
</script>

<script lang="ts">
	import { theme } from "#lib/theme.svelte.ts";

	// The button shows the picked theme, like the layout toggle shows the current layout
	const current = $derived(
		THEME_OPTIONS.find((option) => option.value === theme.preference) ?? THEME_OPTIONS[0],
	);

	function pick(value: ThemePreference) {
		theme.set(value);
		// The dropdown stays open while it has focus
		(document.activeElement as HTMLElement | null)?.blur();
	}
</script>

<!-- For headers without the account menu, e.g. guests on a share link -->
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
	<ul
		tabindex="-1"
		class="menu dropdown-content z-20 mt-2 w-36 rounded-box bg-base-100 p-2 text-base-content shadow [text-shadow:none]"
	>
		{#each THEME_OPTIONS as { value, label, icon: Icon } (value)}
			<li>
				<button
					type="button"
					class:menu-active={theme.preference === value}
					aria-pressed={theme.preference === value}
					onclick={() => pick(value)}
				>
					<Icon class="size-4" />
					{label}
				</button>
			</li>
		{/each}
	</ul>
</div>
