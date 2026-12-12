<script lang="ts">
	import type { PageProps } from "./$types";
	import ExportReview from "#lib/components/review/ExportReview.svelte";

	let { data }: PageProps = $props();
</script>

<ExportReview projectId={data.projectId} timelineId={data.timelineId} exportId={data.exportId} />
