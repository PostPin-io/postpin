import type { HostBridge, NleBridge } from "@postpin-io/plugin-core/bridge";
import type { TimelineSnapshot } from "@postpin-io/shared/types/TimelineSnapshot";
import { CommonAPI, NleAPI, type Rendition } from "./ipc/renderer/PostPin";
import {
	fromWireCapabilities,
	fromWireMarker,
	fromWireSetMarkerResult,
	toWireMarker,
} from "./wire";

// The preload exposes every method, Partial only reflects that eipc can't prove it
function exposed<T>(api: Partial<T> | undefined, name: string) {
	if (!api) throw new Error(`${name} is not exposed, is the PostPin preload loaded?`);
	return api as T;
}

// Electron wraps errors thrown in the main process: "Error invoking remote method 'x': Error: msg".
// Rethrow them with the original message, so callers don't need to know about Electron.
function withCleanErrors<T extends object>(bridge: T): T {
	const clean = (err: unknown) =>
		err instanceof Error
			? new Error(err.message.replace(/^Error invoking remote method '[^']*': (Error: )?/, ""))
			: err;
	return Object.fromEntries(
		Object.entries(bridge).map(([name, method]) => [
			name,
			(...args: unknown[]) => {
				const result = method(...args);
				return result instanceof Promise
					? result.catch((err) => {
							throw clean(err);
						})
					: result;
			},
		]),
	) as T;
}

// The preload calls event listeners across the context bridge, which clones their return value back.
// Listeners like `(p) => (state = p)` return a Svelte state proxy that can't be cloned, so drop the result.
function ignoreResult<E>(listener: (event: E) => unknown) {
	return (event: E) => {
		listener(event);
	};
}

// Runs a call while listening to the progress events it dispatches
async function withEvents<T, E>(
	subscribe: (listener: (event: E) => void) => () => void,
	listener: (event: E) => void,
	call: () => Promise<T>,
) {
	const unsubscribe = subscribe(ignoreResult(listener));
	try {
		return await call();
	} finally {
		unsubscribe();
	}
}

export async function connectHostBridge(): Promise<HostBridge> {
	const api = exposed(CommonAPI, "CommonAPI");
	const transcoding = (await api.canTranscode())
		? {
				getReviewEncoder: () => api.getReviewEncoder(),
				probe: async (file: string) => {
					const m = await api.probe(file);
					const { fps, timecode, frameCount, durationSeconds } = m.timing;
					return {
						...m,
						rotation: m.rotation ?? null,
						duration: m.duration ?? null,
						timing: {
							fps: fps ?? null,
							timecode: timecode ?? null,
							frameCount: frameCount ?? null,
							durationSeconds: durationSeconds ?? null,
						},
					};
				},
				transcode: (
					input: string,
					renditions: Rendition[],
					hasAudio: boolean,
					onProgress: (f: number) => void,
				) =>
					withEvents(api.onTranscodeProgress, onProgress, () =>
						api.transcode(input, renditions, hasAudio),
					),
				removeFile: async (file: string) => {
					await api.removeFile(file);
				},
			}
		: {};
	return withCleanErrors<HostBridge>({
		getServerUrl: () => api.getServerUrl(),
		getDefaultServerUrl: () => api.getDefaultServerUrl(),
		getSession: () => api.getSession(),
		login: (serverUrl, onCode) =>
			withEvents(api.onLoginCode, onCode, () => api.login({ serverBaseUrl: serverUrl })),
		cancelLogin: async () => {
			await api.cancelLogin();
		},
		logout: async () => {
			await api.logout();
		},
		onSessionChanged: (listener) => api.onSessionChanged(ignoreResult(listener)),
		getSettings: () => api.getSettings(),
		saveSettings: async (settings) => {
			await api.saveSettings(settings);
		},
		getFileSize: (path) => api.getFileSize(path),
		uploadFile: (path, partSize, parts, onProgress) =>
			withEvents(api.onUploadProgress, onProgress, () => api.uploadFile(path, partSize, parts)),
		openInBrowser: async (path) => {
			await api.openInBrowser(path);
		},
		pickDirectory: () => api.pickDirectory(),
		setProgress: async (fraction) => {
			await api.setProgress(fraction ?? -1);
		},
		getToken: () => api.getToken(),
		...transcoding,
	});
}

export function connectNleBridge(): NleBridge {
	const api = exposed(NleAPI, "NleAPI");
	return withCleanErrors<NleBridge>({
		getCapabilities: async () => fromWireCapabilities(await api.getCapabilities()),
		getProjectId: () => api.getProjectId(),
		getTimelineInfo: () => api.getTimelineInfo(),
		getMarkers: async () => (await api.getMarkers()).map(fromWireMarker),
		setMarkers: async (markers) =>
			(await api.setMarkers(markers.map(toWireMarker))).map(fromWireSetMarkerResult),
		removeMarkers: async (nleIds) => {
			await api.removeMarkers(nleIds);
		},
		clearMarkers: async () => {
			await api.clearMarkers();
		},
		// sync.ts only calls it when the capabilities say the host can
		ensureCategories: (categories) => api.ensureCategories(categories),
		// the UI only calls it when the capabilities say the host can
		seekTo: async (frame) => {
			await api.seekTo(frame);
		},
		getPlayhead: async () => (await api.getPlayhead()) ?? null,
		// the UI only calls it when the capabilities say the host can
		getRenderRange: async () => {
			const info = await api.getRenderRange();
			return info && { ...info, inOut: info.inOut ?? null };
		},
		getRenderPresets: () => api.getRenderPresets(),
		renderPreview: (onProgress, range) =>
			withEvents(api.onRenderProgress, onProgress, () => api.renderPreview(range ?? null)),
		renderToDisk: (options, onProgress) =>
			withEvents(api.onDiskRenderProgress, onProgress, () => api.renderToDisk(options)),
		buildTimelineSnapshot: async () =>
			(await api.buildTimelineSnapshot()) as TimelineSnapshot | null,
	});
}
