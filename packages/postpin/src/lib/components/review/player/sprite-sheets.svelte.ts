import { SvelteMap } from "svelte/reactivity";

// Seek sprite sheets loaded in this tab, by URL. Shared, so the sheets loaded ahead and those a
// hover preview fetched are there for the stand-in of a slow seek as well
const loaded = new SvelteMap<string, HTMLImageElement>();
// Bookkeeping only: the loaded sheets above are what the pictures react to
// eslint-disable-next-line svelte/prefer-svelte-reactivity
const pending = new Map<string, Promise<void>>();

/** Loads a sheet unless it is loaded or on its way; resolves once it is there or failed */
export function loadSheet(url: string): Promise<void> {
	if (loaded.has(url)) return Promise.resolve();
	let request = pending.get(url);
	if (!request) {
		request = new Promise<void>((resolve) => {
			const image = new Image();
			image.onload = () => {
				loaded.set(url, image);
				pending.delete(url);
				resolve();
			};
			// asked again later, it tries again
			image.onerror = () => {
				pending.delete(url);
				resolve();
			};
			image.src = url;
		});
		pending.set(url, request);
	}
	return request;
}

/** The sheet once loaded; reactive, so a picture waiting for it updates when it arrives */
export function loadedSheet(url: string): HTMLImageElement | undefined {
	return loaded.get(url);
}

/**
 * Loads sheets one after the other, so they take only a little of a slow connection beside the
 * video. Returns the cancel: sheets not started by then are left out.
 */
export function loadSheetsInTurn(urls: string[]): () => void {
	let cancelled = false;
	void (async () => {
		for (const url of urls) {
			if (cancelled) return;
			await loadSheet(url);
		}
	})();
	return () => (cancelled = true);
}
