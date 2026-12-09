import { Body, Controller, Get, Header, Path, Post, Request, Route, Security } from "@tsoa/runtime";
import type {
	DesktopWorkerOrganization,
	WorkerHello,
	WorkerHelloResponse,
	WorkerPoll,
	WorkerPollResponse,
} from "@postpin-io/shared/processing";
import {
	completeStep,
	desktopWorkerOrganizations,
	failStep,
	hello,
	poll,
	startStep,
	stepMultipartAbort,
	stepMultipartComplete,
	stepMultipartParts,
	stepMultipartStart,
	stepSource,
	stepUploadUrl,
	type WorkerPrincipal,
} from "#lib/server/workers.ts";
import { apiCall } from "../access.ts";

interface AuthenticatedRequest {
	user: WorkerPrincipal;
}

/**
 * The runner API for remote workers: PostPin Desktop (signed in) and the headless worker (with a
 * worker key, `Authorization: Bearer ppw_…`). A worker says hello once, then polls: each poll is
 * its heartbeat, renews its leases and claims media. For each step it reads its source and stores
 * its files through presigned URLs, then reports the result. Every call after hello names the
 * worker in the `X-PostPin-Worker` header.
 */
@Route("v1/worker")
@Security("worker")
export class WorkerController extends Controller {
	/** Registers the worker, or updates what it can */
	@Post("hello")
	public async workerHello(
		@Request() request: AuthenticatedRequest,
		@Body() body: WorkerHello,
	): Promise<WorkerHelloResponse> {
		return apiCall(hello(request.user, body));
	}

	/** PostPin Desktop: the organizations its user may offer it for */
	@Get("organizations")
	public async workerOrganizations(
		@Request() request: AuthenticatedRequest,
	): Promise<DesktopWorkerOrganization[]> {
		return apiCall(desktopWorkerOrganizations(request.user));
	}

	/** Heartbeat: renews the leases, claims up to `capacity` media, lists their waiting steps */
	@Post("poll")
	public async workerPoll(
		@Request() request: AuthenticatedRequest,
		@Header("x-postpin-worker") workerId: string | undefined,
		@Body() body: WorkerPoll,
	): Promise<WorkerPollResponse> {
		return apiCall(poll(request.user, workerId, body));
	}

	@Post("steps/{stepId}/start")
	public async startStep(
		@Request() request: AuthenticatedRequest,
		@Header("x-postpin-worker") workerId: string | undefined,
		@Path() stepId: string,
	): Promise<void> {
		await apiCall(startStep(request.user, workerId, stepId));
	}

	/** A presigned URL for the step's source, the one its input names */
	@Post("steps/{stepId}/source")
	public async stepSource(
		@Request() request: AuthenticatedRequest,
		@Header("x-postpin-worker") workerId: string | undefined,
		@Path() stepId: string,
		@Body() body: { source: { kind: "original" } | { kind: "proxy"; proxyId: string } },
	): Promise<{ url: string }> {
		return apiCall(stepSource(request.user, workerId, stepId, body.source));
	}

	/** A presigned PUT for one of the step's (small) output files */
	@Post("steps/{stepId}/upload")
	public async stepUpload(
		@Request() request: AuthenticatedRequest,
		@Header("x-postpin-worker") workerId: string | undefined,
		@Path() stepId: string,
		@Body() body: { key: string; contentType: string },
	): Promise<{ url: string }> {
		return apiCall(stepUploadUrl(request.user, workerId, stepId, body.key, body.contentType));
	}

	/** Starts a multipart upload for a large output file of unknown size */
	@Post("steps/{stepId}/multipart")
	public async stepMultipartStart(
		@Request() request: AuthenticatedRequest,
		@Header("x-postpin-worker") workerId: string | undefined,
		@Path() stepId: string,
		@Body() body: { key: string; contentType: string },
	): Promise<{ uploadId: string }> {
		return apiCall(stepMultipartStart(request.user, workerId, stepId, body.key, body.contentType));
	}

	/** Presigned PUTs for parts, at most 100 at a time */
	@Post("steps/{stepId}/multipart/parts")
	public async stepMultipartParts(
		@Request() request: AuthenticatedRequest,
		@Header("x-postpin-worker") workerId: string | undefined,
		@Path() stepId: string,
		@Body() body: { key: string; uploadId: string; partNumbers: number[] },
	): Promise<{ parts: { partNumber: number; url: string }[] }> {
		return apiCall(stepMultipartParts(request.user, workerId, stepId, body));
	}

	@Post("steps/{stepId}/multipart/complete")
	public async stepMultipartComplete(
		@Request() request: AuthenticatedRequest,
		@Header("x-postpin-worker") workerId: string | undefined,
		@Path() stepId: string,
		@Body() body: { key: string; uploadId: string; parts: { partNumber: number; etag: string }[] },
	): Promise<void> {
		await apiCall(stepMultipartComplete(request.user, workerId, stepId, body));
	}

	@Post("steps/{stepId}/multipart/abort")
	public async stepMultipartAbort(
		@Request() request: AuthenticatedRequest,
		@Header("x-postpin-worker") workerId: string | undefined,
		@Path() stepId: string,
		@Body() body: { key: string; uploadId: string },
	): Promise<void> {
		await apiCall(stepMultipartAbort(request.user, workerId, stepId, body));
	}

	/** The step's result; the server checks and stores it */
	@Post("steps/{stepId}/complete")
	public async completeStep(
		@Request() request: AuthenticatedRequest,
		@Header("x-postpin-worker") workerId: string | undefined,
		@Path() stepId: string,
		@Body() body: { result: unknown },
	): Promise<void> {
		await apiCall(completeStep(request.user, workerId, stepId, body.result));
	}

	/** The step failed here; the server runs it instead */
	@Post("steps/{stepId}/fail")
	public async failStep(
		@Request() request: AuthenticatedRequest,
		@Header("x-postpin-worker") workerId: string | undefined,
		@Path() stepId: string,
		@Body() body: { error: string },
	): Promise<void> {
		await apiCall(failStep(request.user, workerId, stepId, body.error));
	}
}
