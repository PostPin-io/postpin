import type { PageLoad } from "./$types";

// Keep the IDs with this review while the global page params switch to the export list.
export const load: PageLoad = ({ params }) => ({
	projectId: params.project,
	timelineId: params.timeline,
	exportId: params.export,
});
