<!-- A moment as "Today, 14:32" (tables) or "5 h" (compact, cards), exact in its tooltip; keeps itself current -->
<script lang="ts">
	import { exactDateTime, formatCompactTime, formatRelativeTime } from "#lib/relative-time.ts";

	let { date, compact = false }: { date: Date | string; compact?: boolean } = $props();

	const at = $derived(new Date(date));
	// The server renders with its own clock; the browser takes over with its own, then ticks
	let now = $state(new Date());
	$effect(() => {
		now = new Date();
		const timer = setInterval(() => (now = new Date()), 30_000);
		return () => clearInterval(timer);
	});
</script>

<time datetime={at.toISOString()} title={exactDateTime.format(at)}>
	{compact ? formatCompactTime(at, now) : formatRelativeTime(at, now)}
</time>
