/* eslint-disable */

import { contextBridge, ipcRenderer } from "electron";
export * from "../common/PostPin.js";
import {
	PaletteColor,
	Capabilities,
	FrameRange,
	FrameRate,
	RenderRangeInfo,
	NewCategory,
	NleMarker,
	SetMarkerResult,
	RenderProgress,
	UploadPartUrl,
	UploadedPart,
	UploadProgress,
	Settings,
	DiskRenderOptions,
	LoginConfig,
	LoginCode,
	ProbedTiming,
	ProbedMedia,
	Rendition,
	HlsRange,
	HlsSegment,
	HlsInfo,
	EncodedProxy,
	ICommonAPIImpl,
	ICommonAPIRenderer,
	TimelineInfo,
	INleAPIImpl,
	INleAPIRenderer,
} from "../common/PostPin.js";
import {
	$eipc_validator$_PaletteColor,
	$eipc_validator$_Capabilities,
	$eipc_validator$_FrameRange,
	$eipc_validator$_FrameRate,
	$eipc_validator$_RenderRangeInfo,
	$eipc_validator$_NewCategory,
	$eipc_validator$_NleMarker,
	$eipc_validator$_SetMarkerResult,
	$eipc_validator$_RenderProgress,
	$eipc_validator$_UploadPartUrl,
	$eipc_validator$_UploadedPart,
	$eipc_validator$_UploadProgress,
	$eipc_validator$_Settings,
	$eipc_validator$_DiskRenderOptions,
	$eipc_validator$_LoginConfig,
	$eipc_validator$_LoginCode,
	$eipc_validator$_ProbedTiming,
	$eipc_validator$_ProbedMedia,
	$eipc_validator$_Rendition,
	$eipc_validator$_HlsRange,
	$eipc_validator$_HlsSegment,
	$eipc_validator$_HlsInfo,
	$eipc_validator$_EncodedProxy,
	$eipc_validator$_TimelineInfo,
} from "../common-runtime/PostPin.js";
const $$ipcPrefix$$ = "$eipc_message$_b253405e728e85a6823b2e9d6353d051_$_PostPin_$_";
import { webFrame } from "electron/renderer";
function $eipc_event_validator$_App() {
	if (
		("frameToken" in webFrame && webFrame.top && "frameToken" in webFrame.top
			? webFrame.top.frameToken === webFrame.frameToken
			: webFrame.top?.routingId === webFrame.routingId) === true
	)
		return true;
	return false;
}
export const CommonAPI: Partial<ICommonAPIRenderer> = {
	getServerUrl() {
		return ipcRenderer.invoke($$ipcPrefix$$ + "CommonAPI_$_getServerUrl");
	},
	getDefaultServerUrl() {
		return ipcRenderer.invoke($$ipcPrefix$$ + "CommonAPI_$_getDefaultServerUrl");
	},
	getSession() {
		return ipcRenderer.invoke($$ipcPrefix$$ + "CommonAPI_$_getSession");
	},
	getToken() {
		return ipcRenderer.invoke($$ipcPrefix$$ + "CommonAPI_$_getToken");
	},
	login(config: LoginConfig) {
		return ipcRenderer.invoke($$ipcPrefix$$ + "CommonAPI_$_login", config);
	},
	cancelLogin() {
		return ipcRenderer.invoke($$ipcPrefix$$ + "CommonAPI_$_cancelLogin");
	},
	logout() {
		return ipcRenderer.invoke($$ipcPrefix$$ + "CommonAPI_$_logout");
	},
	onLoginCode(fn: (code: LoginCode) => void) {
		const handler = (e: unknown, code: LoginCode) => fn(code);
		const $$channel$$ = $$ipcPrefix$$ + "CommonAPI_$_loginCode";
		ipcRenderer.on($$channel$$, handler);
		return () => {
			ipcRenderer.removeListener($$channel$$, handler);
		};
	},
	onSessionChanged(fn: (session: unknown) => void) {
		const handler = (e: unknown, session: unknown) => fn(session);
		const $$channel$$ = $$ipcPrefix$$ + "CommonAPI_$_sessionChanged";
		ipcRenderer.on($$channel$$, handler);
		return () => {
			ipcRenderer.removeListener($$channel$$, handler);
		};
	},
	getSettings() {
		return ipcRenderer.invoke($$ipcPrefix$$ + "CommonAPI_$_getSettings");
	},
	saveSettings(settings: Settings) {
		return ipcRenderer.invoke($$ipcPrefix$$ + "CommonAPI_$_saveSettings", settings);
	},
	getFileSize(path: string) {
		return ipcRenderer.invoke($$ipcPrefix$$ + "CommonAPI_$_getFileSize", path);
	},
	uploadFile(path: string, partSize: number, parts: UploadPartUrl[]) {
		return ipcRenderer.invoke($$ipcPrefix$$ + "CommonAPI_$_uploadFile", path, partSize, parts);
	},
	onUploadProgress(fn: (progress: UploadProgress) => void) {
		const handler = (e: unknown, progress: UploadProgress) => fn(progress);
		const $$channel$$ = $$ipcPrefix$$ + "CommonAPI_$_uploadProgress";
		ipcRenderer.on($$channel$$, handler);
		return () => {
			ipcRenderer.removeListener($$channel$$, handler);
		};
	},
	openInBrowser(path: string) {
		return ipcRenderer.invoke($$ipcPrefix$$ + "CommonAPI_$_openInBrowser", path);
	},
	pickDirectory() {
		return ipcRenderer.invoke($$ipcPrefix$$ + "CommonAPI_$_pickDirectory");
	},
	setProgress(fraction: number) {
		return ipcRenderer.invoke($$ipcPrefix$$ + "CommonAPI_$_setProgress", fraction);
	},
	canTranscode() {
		return ipcRenderer.invoke($$ipcPrefix$$ + "CommonAPI_$_canTranscode");
	},
	getReviewEncoder() {
		return ipcRenderer.invoke($$ipcPrefix$$ + "CommonAPI_$_getReviewEncoder");
	},
	probe(path: string) {
		return ipcRenderer.invoke($$ipcPrefix$$ + "CommonAPI_$_probe", path);
	},
	transcode(input: string, renditions: Rendition[], hasAudio: boolean) {
		return ipcRenderer.invoke($$ipcPrefix$$ + "CommonAPI_$_transcode", input, renditions, hasAudio);
	},
	onTranscodeProgress(fn: (fraction: number) => void) {
		const handler = (e: unknown, fraction: number) => fn(fraction);
		const $$channel$$ = $$ipcPrefix$$ + "CommonAPI_$_transcodeProgress";
		ipcRenderer.on($$channel$$, handler);
		return () => {
			ipcRenderer.removeListener($$channel$$, handler);
		};
	},
	removeFile(path: string) {
		return ipcRenderer.invoke($$ipcPrefix$$ + "CommonAPI_$_removeFile", path);
	},
};
const $eipc_impl$__init_CommonAPI = (localBridged: Record<string, any>) => {
	if (!$eipc_event_validator$_App()) return;
	localBridged["PostPin"] = localBridged["PostPin"] || {};
	localBridged["PostPin"]["CommonAPI"] = CommonAPI;
};
export const NleAPI: Partial<INleAPIRenderer> = {
	getCapabilities() {
		return ipcRenderer.invoke($$ipcPrefix$$ + "NleAPI_$_getCapabilities");
	},
	getProjectId() {
		return ipcRenderer.invoke($$ipcPrefix$$ + "NleAPI_$_getProjectId");
	},
	getTimelineInfo() {
		return ipcRenderer.invoke($$ipcPrefix$$ + "NleAPI_$_getTimelineInfo");
	},
	getMarkers() {
		return ipcRenderer.invoke($$ipcPrefix$$ + "NleAPI_$_getMarkers");
	},
	setMarkers(markers: NleMarker[]) {
		return ipcRenderer.invoke($$ipcPrefix$$ + "NleAPI_$_setMarkers", markers);
	},
	removeMarkers(nleIds: string[]) {
		return ipcRenderer.invoke($$ipcPrefix$$ + "NleAPI_$_removeMarkers", nleIds);
	},
	clearMarkers() {
		return ipcRenderer.invoke($$ipcPrefix$$ + "NleAPI_$_clearMarkers");
	},
	ensureCategories(categories: NewCategory[]) {
		return ipcRenderer.invoke($$ipcPrefix$$ + "NleAPI_$_ensureCategories", categories);
	},
	seekTo(frame: number) {
		return ipcRenderer.invoke($$ipcPrefix$$ + "NleAPI_$_seekTo", frame);
	},
	getPlayhead() {
		return ipcRenderer.invoke($$ipcPrefix$$ + "NleAPI_$_getPlayhead");
	},
	getRenderRange() {
		return ipcRenderer.invoke($$ipcPrefix$$ + "NleAPI_$_getRenderRange");
	},
	getRenderPresets() {
		return ipcRenderer.invoke($$ipcPrefix$$ + "NleAPI_$_getRenderPresets");
	},
	renderPreview(range: FrameRange | null) {
		return ipcRenderer.invoke($$ipcPrefix$$ + "NleAPI_$_renderPreview", range);
	},
	onRenderProgress(fn: (progress: RenderProgress) => void) {
		const handler = (e: unknown, progress: RenderProgress) => fn(progress);
		const $$channel$$ = $$ipcPrefix$$ + "NleAPI_$_renderProgress";
		ipcRenderer.on($$channel$$, handler);
		return () => {
			ipcRenderer.removeListener($$channel$$, handler);
		};
	},
	renderToDisk(options: DiskRenderOptions) {
		return ipcRenderer.invoke($$ipcPrefix$$ + "NleAPI_$_renderToDisk", options);
	},
	onDiskRenderProgress(fn: (progress: RenderProgress) => void) {
		const handler = (e: unknown, progress: RenderProgress) => fn(progress);
		const $$channel$$ = $$ipcPrefix$$ + "NleAPI_$_diskRenderProgress";
		ipcRenderer.on($$channel$$, handler);
		return () => {
			ipcRenderer.removeListener($$channel$$, handler);
		};
	},
	buildTimelineSnapshot() {
		return ipcRenderer.invoke($$ipcPrefix$$ + "NleAPI_$_buildTimelineSnapshot");
	},
};
const $eipc_impl$__init_NleAPI = (localBridged: Record<string, any>) => {
	if (!$eipc_event_validator$_App()) return;
	localBridged["PostPin"] = localBridged["PostPin"] || {};
	localBridged["PostPin"]["NleAPI"] = NleAPI;
};

// Initialize context bridge
const $$bridged$$ = {} as Record<string, any>;
$eipc_impl$__init_CommonAPI($$bridged$$);
$eipc_impl$__init_NleAPI($$bridged$$);
for (const [key, value] of Object.entries($$bridged$$)) {
	contextBridge.exposeInMainWorld(key, value);
}
