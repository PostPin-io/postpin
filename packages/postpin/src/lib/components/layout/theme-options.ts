import Monitor from "@lucide/svelte/icons/monitor";
import Moon from "@lucide/svelte/icons/moon";
import Sun from "@lucide/svelte/icons/sun";
import type { ThemePreference } from "#lib/theme.svelte.ts";

/** The choices of the theme switch, in the account menu and on share links */
export const THEME_OPTIONS: { value: ThemePreference; label: string; icon: typeof Sun }[] = [
	{ value: "system", label: "System", icon: Monitor },
	{ value: "light", label: "Light", icon: Sun },
	{ value: "dark", label: "Dark", icon: Moon },
];
