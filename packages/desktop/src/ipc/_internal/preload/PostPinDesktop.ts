/* eslint-disable */

import { contextBridge, ipcRenderer } from "electron";
export * from "../common/PostPinDesktop.js";
import {
	HostOption,
	UploadRequest,
	IDesktopAPIImpl,
	IDesktopAPIRenderer,
	AvailableUpdate,
	IUpdaterAPIImpl,
	IUpdaterAPIRenderer,
	WorkerOrganization,
	WorkerStatus,
	WorkerSettings,
	IWorkerAPIImpl,
	IWorkerAPIRenderer,
} from "../common/PostPinDesktop.js";
import {
	$eipc_validator$_HostOption,
	$eipc_validator$_UploadRequest,
	$eipc_validator$_AvailableUpdate,
	$eipc_validator$_WorkerOrganization,
	$eipc_validator$_WorkerStatus,
	$eipc_validator$_WorkerSettings,
} from "../common-runtime/PostPinDesktop.js";
const $$ipcPrefix$$ = "$eipc_message$_e6e0d91c760d905d29d906268a682ae9_$_PostPinDesktop_$_";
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
export const DesktopAPI: Partial<IDesktopAPIRenderer> = {
	listHosts() {
		return ipcRenderer.invoke($$ipcPrefix$$ + "DesktopAPI_$_listHosts");
	},
	getSelectedHost() {
		return ipcRenderer.invoke($$ipcPrefix$$ + "DesktopAPI_$_getSelectedHost");
	},
	selectHost(id: string) {
		return ipcRenderer.invoke($$ipcPrefix$$ + "DesktopAPI_$_selectHost", id);
	},
	pickVideoFiles() {
		return ipcRenderer.invoke($$ipcPrefix$$ + "DesktopAPI_$_pickVideoFiles");
	},
	takeUploadRequest() {
		return ipcRenderer.invoke($$ipcPrefix$$ + "DesktopAPI_$_takeUploadRequest");
	},
	onUploadRequested(fn: (request: UploadRequest) => void) {
		const handler = (e: unknown, request: UploadRequest) => fn(request);
		const $$channel$$ = $$ipcPrefix$$ + "DesktopAPI_$_uploadRequested";
		ipcRenderer.on($$channel$$, handler);
		return () => {
			ipcRenderer.removeListener($$channel$$, handler);
		};
	},
};
const $eipc_impl$__init_DesktopAPI = (localBridged: Record<string, any>) => {
	if (!$eipc_event_validator$_App()) return;
	localBridged["PostPinDesktop"] = localBridged["PostPinDesktop"] || {};
	localBridged["PostPinDesktop"]["DesktopAPI"] = DesktopAPI;
};
export const UpdaterAPI: Partial<IUpdaterAPIRenderer> = {
	checkForUpdate() {
		return ipcRenderer.invoke($$ipcPrefix$$ + "UpdaterAPI_$_checkForUpdate");
	},
	downloadUpdate() {
		return ipcRenderer.invoke($$ipcPrefix$$ + "UpdaterAPI_$_downloadUpdate");
	},
	onUpdateProgress(fn: (fraction: number) => void) {
		const handler = (e: unknown, fraction: number) => fn(fraction);
		const $$channel$$ = $$ipcPrefix$$ + "UpdaterAPI_$_updateProgress";
		ipcRenderer.on($$channel$$, handler);
		return () => {
			ipcRenderer.removeListener($$channel$$, handler);
		};
	},
	installUpdate() {
		return ipcRenderer.invoke($$ipcPrefix$$ + "UpdaterAPI_$_installUpdate");
	},
};
const $eipc_impl$__init_UpdaterAPI = (localBridged: Record<string, any>) => {
	if (!$eipc_event_validator$_App()) return;
	localBridged["PostPinDesktop"] = localBridged["PostPinDesktop"] || {};
	localBridged["PostPinDesktop"]["UpdaterAPI"] = UpdaterAPI;
};
export const WorkerAPI: Partial<IWorkerAPIRenderer> = {
	getWorkerStatus() {
		return ipcRenderer.invoke($$ipcPrefix$$ + "WorkerAPI_$_getWorkerStatus");
	},
	getWorkerOrganizations() {
		return ipcRenderer.invoke($$ipcPrefix$$ + "WorkerAPI_$_getWorkerOrganizations");
	},
	saveWorkerSettings(settings: WorkerSettings) {
		return ipcRenderer.invoke($$ipcPrefix$$ + "WorkerAPI_$_saveWorkerSettings", settings);
	},
	onWorkerStatusChanged(fn: (status: WorkerStatus) => void) {
		const handler = (e: unknown, status: WorkerStatus) => fn(status);
		const $$channel$$ = $$ipcPrefix$$ + "WorkerAPI_$_workerStatusChanged";
		ipcRenderer.on($$channel$$, handler);
		return () => {
			ipcRenderer.removeListener($$channel$$, handler);
		};
	},
};
const $eipc_impl$__init_WorkerAPI = (localBridged: Record<string, any>) => {
	if (!$eipc_event_validator$_App()) return;
	localBridged["PostPinDesktop"] = localBridged["PostPinDesktop"] || {};
	localBridged["PostPinDesktop"]["WorkerAPI"] = WorkerAPI;
};

// Initialize context bridge
const $$bridged$$ = {} as Record<string, any>;
$eipc_impl$__init_DesktopAPI($$bridged$$);
$eipc_impl$__init_UpdaterAPI($$bridged$$);
$eipc_impl$__init_WorkerAPI($$bridged$$);
for (const [key, value] of Object.entries($$bridged$$)) {
	contextBridge.exposeInMainWorld(key, value);
}
