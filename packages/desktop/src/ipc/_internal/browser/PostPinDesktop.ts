/* eslint-disable */

import { app as $$app$$ } from "electron";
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
import * as $eipc$ from "../browser-runtime.js";
const $$ipcPrefix$$ = "$eipc_message$_aac025eed498d79f1a75f0d523794c13_$_PostPinDesktop_$_";
// Interfaces are declared as data and wired up by ../browser-runtime.ts:
//   methods: [name, [[argName, validator], ...], resultValidator?]  ([Sync] methods append null|validator, 'sync')
//   stores:  [name, stateValidator]
//   events:  [name, [[argName, validator], ...]]
function $eipc_event_validator$_App(event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) {
	if ((event.senderFrame?.parent === null) === true) return true;
	return false;
}
export interface IDesktopAPIDispatcher {
	dispatchUploadRequested(arg_request: UploadRequest): void;
}
export const DesktopAPI = /*#__PURE__*/ $eipc$.defineInterface<
	IDesktopAPIImpl,
	IDesktopAPIRenderer,
	IDesktopAPIDispatcher
>($$ipcPrefix$$, "DesktopAPI", $eipc_event_validator$_App, {
	methods: [
		["listHosts", [], $eipc$.arrayOf($eipc_validator$_HostOption)],
		["getSelectedHost", [], $eipc$.string],
		["selectHost", [["id", $eipc$.string]], $eipc$.boolean],
		["pickVideoFiles", [], $eipc$.arrayOf($eipc$.string)],
		["takeUploadRequest", [], $eipc$.nullable($eipc_validator$_UploadRequest)],
	],
	events: [["uploadRequested", [["request", $eipc_validator$_UploadRequest]]]],
});
export interface IUpdaterAPIDispatcher {
	dispatchUpdateProgress(arg_fraction: number): void;
}
export const UpdaterAPI = /*#__PURE__*/ $eipc$.defineInterface<
	IUpdaterAPIImpl,
	IUpdaterAPIRenderer,
	IUpdaterAPIDispatcher
>($$ipcPrefix$$, "UpdaterAPI", $eipc_event_validator$_App, {
	methods: [
		["checkForUpdate", [], $eipc$.nullable($eipc_validator$_AvailableUpdate)],
		["downloadUpdate", [], $eipc$.boolean],
		["installUpdate", [], $eipc$.boolean],
	],
	events: [["updateProgress", [["fraction", $eipc$.number]]]],
});
export interface IWorkerAPIDispatcher {
	dispatchWorkerStatusChanged(arg_status: WorkerStatus): void;
}
export const WorkerAPI = /*#__PURE__*/ $eipc$.defineInterface<
	IWorkerAPIImpl,
	IWorkerAPIRenderer,
	IWorkerAPIDispatcher
>($$ipcPrefix$$, "WorkerAPI", $eipc_event_validator$_App, {
	methods: [
		["getWorkerStatus", [], $eipc_validator$_WorkerStatus],
		["getWorkerOrganizations", [], $eipc$.arrayOf($eipc_validator$_WorkerOrganization)],
		[
			"saveWorkerSettings",
			[["settings", $eipc_validator$_WorkerSettings]],
			$eipc_validator$_WorkerStatus,
		],
	],
	events: [["workerStatusChanged", [["status", $eipc_validator$_WorkerStatus]]]],
});
