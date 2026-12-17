import { refreshAll } from "$app/navigation";
import { navigating } from "$app/state";

/**
 * refreshAll() for refreshes that aren't tied to what the user just did (e.g. an upload finishing
 * in the background): waits for a pending navigation first.
 *
 * refreshAll() during a navigation still reloads the queries of the page being left, outside the
 * navigation. Their results come in as a separate Svelte update that Svelte (5.57) fails to combine
 * with the pending navigation, so components showing both, like the header's breadcrumbs, can stay
 * on the previous page until a reload. After a refresh the user started, navigate with
 * `goto(…, { refreshAll: true })` instead.
 */
export async function refreshAllWhenIdle() {
	let waitedFor: Promise<void> | null = null;
	// A navigation started while waiting for the previous one is waited for, too
	while (navigating.complete && navigating.complete !== waitedFor) {
		waitedFor = navigating.complete;
		await waitedFor.catch(() => {});
	}
	await refreshAll();
}
