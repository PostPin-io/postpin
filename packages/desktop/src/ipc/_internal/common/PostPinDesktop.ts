/* eslint-disable */

export interface IPCStore<T> {
	getState(): Promise<T>;
	getStateSync(): T;
	onStateChange(fn: (newState: T) => void): () => void;
}
export interface HostOption {
	id: string;
	name: string;
}
export interface UploadRequest {
	serverUrl?: string;
	projectId?: string;
	timelineId?: string;
}
export interface IDesktopAPIImpl {
	listHosts(): Promise<HostOption[]> | HostOption[];
	getSelectedHost(): Promise<string> | string;
	selectHost(id: string): Promise<boolean> | boolean;
	pickVideoFiles(): Promise<string[]> | string[];
	takeUploadRequest(): Promise<UploadRequest | null> | UploadRequest | null;
}
export interface IDesktopAPIRenderer {
	listHosts(): Promise<HostOption[]>;
	getSelectedHost(): Promise<string>;
	selectHost(id: string): Promise<boolean>;
	pickVideoFiles(): Promise<string[]>;
	takeUploadRequest(): Promise<UploadRequest | null>;
	onUploadRequested(fn: (request: UploadRequest) => void): () => void;
}
export interface AvailableUpdate {
	version: string;
	apiVersion?: number;
}
export interface IUpdaterAPIImpl {
	checkForUpdate(): Promise<AvailableUpdate | null> | AvailableUpdate | null;
	downloadUpdate(): Promise<boolean> | boolean;
	installUpdate(): Promise<boolean> | boolean;
}
export interface IUpdaterAPIRenderer {
	checkForUpdate(): Promise<AvailableUpdate | null>;
	downloadUpdate(): Promise<boolean>;
	installUpdate(): Promise<boolean>;
	onUpdateProgress(fn: (fraction: number) => void): () => void;
}
export interface WorkerOrganization {
	id: string;
	name: string;
	allowed: boolean;
	offered: boolean;
}
export interface WorkerStatus {
	enabled: boolean;
	state: string;
	problem?: string;
	media: number;
	step?: string;
	progress?: number;
	encoder?: string;
	uploadLimitMbit: number;
	pauseOnBattery: boolean;
}
export interface WorkerSettings {
	enabled: boolean;
	organizationIds: string[];
	uploadLimitMbit: number;
	pauseOnBattery: boolean;
}
export interface IWorkerAPIImpl {
	getWorkerStatus(): Promise<WorkerStatus> | WorkerStatus;
	getWorkerOrganizations(): Promise<WorkerOrganization[]> | WorkerOrganization[];
	saveWorkerSettings(settings: WorkerSettings): Promise<WorkerStatus> | WorkerStatus;
}
export interface IWorkerAPIRenderer {
	getWorkerStatus(): Promise<WorkerStatus>;
	getWorkerOrganizations(): Promise<WorkerOrganization[]>;
	saveWorkerSettings(settings: WorkerSettings): Promise<WorkerStatus>;
	onWorkerStatusChanged(fn: (status: WorkerStatus) => void): () => void;
}
