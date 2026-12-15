<script lang="ts">
	// The guide button: starts a tour right where its feature is, see docs/guides/README.md
	// (rule 4). Only while the tour isn't done or skipped, and only with guides switched on.
	// Put it next to the element the tour's first step highlights.
	import GraduationCap from "@lucide/svelte/icons/graduation-cap";
	import { page } from "$app/state";
	import { authClient } from "#lib/auth-client.ts";
	import { GUIDES, GUIDE_STYLE, roleCanDo, type Guide, type GuideId } from "#lib/guides.ts";
	import { toOrgRole } from "#lib/roles.ts";
	import { guideState, isOpen, requestGuide } from "./guide-state.svelte.ts";
	import {
		getGuideAbilities,
		getGuideAvailability,
		getGuideProgress,
		getGuidesEnabled,
		getGuidesOnExport,
	} from "./guides.remote.ts";

	interface Props {
		guide: GuideId;
		class?: string;
	}
	let { guide, class: className = "" }: Props = $props();

	const definition = $derived<Guide>(GUIDES.find((g) => g.id === guide)!);
	const title = $derived(definition.title);
	// The role's minimum (rule 17): no button for a tour the user's role can't do
	const activeMember = authClient.useActiveMember();
	const role = $derived(toOrgRole($activeMember.data?.role));
	// Signed-in pages only: guests have no progress to read
	const signedIn = $derived(!!page.route.id?.startsWith("/(root)/"));
	// .current, not await: a button must never hold up the header it sits in
	const progress = $derived(signedIn ? getGuideProgress().current : undefined);
	const enabled = $derived(guideState.enabled ?? (signedIn ? getGuidesEnabled().current : false));
	const availability = $derived(signedIn ? getGuideAvailability().current : undefined);
	const abilities = $derived(
		signedIn ? getGuideAbilities($activeMember.data?.organizationId ?? null).current : undefined,
	);
	// On an export the right depends on the access there: a Viewer leaves no markers (rule 17)
	const exportId = $derived(signedIn && definition.onExport ? page.params.export : undefined);
	const onExport = $derived(exportId ? getGuidesOnExport(exportId).current : undefined);
	const allowedHere = $derived(!exportId || onExport?.[guide] === true);

	const visible = $derived(
		enabled === true &&
			!!progress &&
			!!availability &&
			availability[guide] !== false &&
			isOpen(progress, guide) &&
			!!abilities &&
			roleCanDo(definition, { ...abilities, role }) &&
			allowedHere &&
			guideState.running === null,
	);
</script>

{#if visible}
	<button
		type="button"
		class="btn btn-circle shrink-0 btn-xs {GUIDE_STYLE.tour.button} {className}"
		title="Tour: {title}"
		aria-label="Start the tour: {title}"
		onclick={() => requestGuide(guide)}
	>
		<GraduationCap class="size-3.5" />
	</button>
{/if}
