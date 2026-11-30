<script lang="ts" generics="T extends string | number">
	// Picks one of a few values, full width, the chosen one in the primary color: the one way the
	// player bar's popovers offer a choice (quality, safe zone, cut sensitivity).
	let {
		options,
		value,
		onselect,
		label,
		disabled = false,
		size = "btn-xs",
	}: {
		options: {
			value: T;
			label: string;
			title?: string;
			disabled?: boolean;
			/** Shows a spinner while the choice is being saved */
			busy?: boolean;
		}[];
		/** No option is highlighted when it is undefined, e.g. while greyed out */
		value: T | undefined;
		onselect: (value: T) => void;
		label: string;
		disabled?: boolean;
		size?: "btn-xs" | "btn-sm";
	} = $props();
</script>

<div class="join w-full" role="radiogroup" aria-label={label}>
	{#each options as option (option.value)}
		<button
			type="button"
			role="radio"
			aria-checked={value === option.value}
			class="btn join-item min-w-0 flex-1 flex-nowrap px-1 {size}"
			class:btn-primary={value === option.value}
			disabled={disabled || option.disabled}
			title={option.title}
			onclick={() => onselect(option.value)}
		>
			{#if option.busy}<span class="loading loading-xs loading-spinner"></span>{/if}
			<span class="truncate">{option.label}</span>
		</button>
	{/each}
</div>
