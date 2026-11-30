<script lang="ts">
	import type { LayoutProps } from "./$types";

	let { children }: LayoutProps = $props();
</script>

<!-- The page scrolls inside this element, like the app, so the sticky navbar stays on top -->
<div class="h-full overflow-y-auto scroll-smooth">
	{@render children()}
</div>
