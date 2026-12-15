import type { FileSource } from "@postpin-io/plugin-core/bridge";
import { DesktopAPI, type IDesktopAPIRenderer } from "../ipc/renderer/PostPinDesktop";

declare global {
	interface Window {
		/** see preload.ts */
		postpinFiles?: { pathOf(file: File): string };
	}
}

/** Video files to upload without an editing program: dropped, picked, or asked for by a link */
export function connectFileSource(): FileSource {
	if (!DesktopAPI || !window.postpinFiles) {
		throw new Error("DesktopAPI is not exposed, is the desktop preload loaded?");
	}
	const api = DesktopAPI as IDesktopAPIRenderer;
	const files = window.postpinFiles;
	return {
		pathOf: (file) => files.pathOf(file),
		pickVideoFiles: () => api.pickVideoFiles(),
		onUploadRequest(listener) {
			// the main process keeps the request until it's taken: a link that started the app came
			// before anyone listened
			const take = () =>
				api.takeUploadRequest().then((request) => {
					if (request) listener(request);
				});
			const unsubscribe = api.onUploadRequested(() => {
				void take();
			});
			void take();
			return unsubscribe;
		},
	};
}
