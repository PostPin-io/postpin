/* eslint-disable */

export function $eipc_validator$_HostOption(value: any): boolean {
	if (!value || typeof value !== "object") return false;

	// HostOption.id
	if (!(typeof value.id === "string")) return false;

	// HostOption.name
	if (!(typeof value.name === "string")) return false;
	return true;
}
export function $eipc_validator$_UploadRequest(value: any): boolean {
	if (!value || typeof value !== "object") return false;

	// UploadRequest.serverUrl
	if (typeof value.serverUrl !== "undefined") {
		if (!(typeof value.serverUrl === "string")) return false;
	}

	// UploadRequest.projectId
	if (typeof value.projectId !== "undefined") {
		if (!(typeof value.projectId === "string")) return false;
	}

	// UploadRequest.timelineId
	if (typeof value.timelineId !== "undefined") {
		if (!(typeof value.timelineId === "string")) return false;
	}
	return true;
}
export function $eipc_validator$_AvailableUpdate(value: any): boolean {
	if (!value || typeof value !== "object") return false;

	// AvailableUpdate.version
	if (!(typeof value.version === "string")) return false;

	// AvailableUpdate.apiVersion
	if (typeof value.apiVersion !== "undefined") {
		if (!(typeof value.apiVersion === "number")) return false;
	}
	return true;
}
export function $eipc_validator$_WorkerOrganization(value: any): boolean {
	if (!value || typeof value !== "object") return false;

	// WorkerOrganization.id
	if (!(typeof value.id === "string")) return false;

	// WorkerOrganization.name
	if (!(typeof value.name === "string")) return false;

	// WorkerOrganization.allowed
	if (!(typeof value.allowed === "boolean")) return false;

	// WorkerOrganization.offered
	if (!(typeof value.offered === "boolean")) return false;
	return true;
}
export function $eipc_validator$_WorkerStatus(value: any): boolean {
	if (!value || typeof value !== "object") return false;

	// WorkerStatus.enabled
	if (!(typeof value.enabled === "boolean")) return false;

	// WorkerStatus.state
	if (!(typeof value.state === "string")) return false;

	// WorkerStatus.problem
	if (typeof value.problem !== "undefined") {
		if (!(typeof value.problem === "string")) return false;
	}

	// WorkerStatus.media
	if (!(typeof value.media === "number")) return false;

	// WorkerStatus.step
	if (typeof value.step !== "undefined") {
		if (!(typeof value.step === "string")) return false;
	}

	// WorkerStatus.progress
	if (typeof value.progress !== "undefined") {
		if (!(typeof value.progress === "number")) return false;
	}

	// WorkerStatus.encoder
	if (typeof value.encoder !== "undefined") {
		if (!(typeof value.encoder === "string")) return false;
	}

	// WorkerStatus.uploadLimitMbit
	if (!(typeof value.uploadLimitMbit === "number")) return false;

	// WorkerStatus.pauseOnBattery
	if (!(typeof value.pauseOnBattery === "boolean")) return false;
	return true;
}
export function $eipc_validator$_WorkerSettings(value: any): boolean {
	if (!value || typeof value !== "object") return false;

	// WorkerSettings.enabled
	if (!(typeof value.enabled === "boolean")) return false;

	// WorkerSettings.organizationIds
	if (!(
		Array.isArray(value.organizationIds) &&
		value.organizationIds.every((v: any) => typeof v === "string")
	))
		return false;

	// WorkerSettings.uploadLimitMbit
	if (!(typeof value.uploadLimitMbit === "number")) return false;

	// WorkerSettings.pauseOnBattery
	if (!(typeof value.pauseOnBattery === "boolean")) return false;
	return true;
}
