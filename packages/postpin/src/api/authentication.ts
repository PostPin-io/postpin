import type { Request } from "@hapi/hapi";
import { HttpError } from "./HttpError.ts";
import { apiCall } from "./access.ts";
import { authenticateWorker } from "#lib/server/workers.ts";

/** Called by the generated routes for every operation with @Security */
export async function hapiAuthentication(
	request: Request,
	securityName: string,
	// eslint-disable-next-line @typescript-eslint/no-unused-vars
	_scopes?: string[],
) {
	// remote workers: a worker key, or a signed in PostPin Desktop
	if (securityName === "worker") {
		const authorization: unknown = request.headers["authorization"];
		return apiCall(
			authenticateWorker(
				typeof authorization === "string" ? authorization : undefined,
				request.app.locals,
			),
		);
	}
	if (securityName !== "session")
		throw new HttpError(500, `Unknown security scheme: ${securityName}`);
	const { user, session } = request.app.locals;
	if (!user || !session) throw new HttpError(401, "Not signed in");
	return user;
}
