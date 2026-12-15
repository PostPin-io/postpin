import { isHttpError } from "@sveltejs/kit";
import { authorize, pluginAllowed, pluginAllowedAt, type Target } from "#lib/server/org-access.ts";
import { HttpError, PluginRoleError } from "./HttpError.ts";
import type { Action, Area } from "#lib/roles.ts";

/**
 * The REST API is the plugins' API, and the plugins need the plugin right on the target: Editor or
 * Manager there (owners and admins everywhere; who may start projects, for creating one). A
 * reviewer or viewer learns that their access is the reason: on what they may read, and instead of
 * a bare "Not allowed" on what they may see but not do (e.g. uploading). Targets they can't reach
 * at all stay 404, so the API doesn't reveal that they exist.
 */
export async function apiAuthorize<A extends Area>(area: A, action: Action<A>, target: Target) {
	const result = await apiPluginCall(target, authorize(area, action, target));
	if (!pluginAllowed(result.member, result.grant)) throw new PluginRoleError();
	return result;
}

/**
 * apiCall() for server code that authorizes on its own (#lib/server/export-upload.ts): a 403 for
 * someone without the plugin right there becomes the PluginRoleError. Such code never succeeds for
 * them (uploading needs Editor too), so only its refusal needs translating.
 */
export async function apiPluginCall<T>(target: Target, promise: Promise<T>): Promise<T> {
	try {
		return await apiCall(promise);
	} catch (e) {
		if (e instanceof HttpError && e.status === 403) {
			const allowed = await apiCall(pluginAllowedAt(target));
			if (allowed === false) throw new PluginRoleError();
		}
		throw e;
	}
}

/** Runs SvelteKit-throwing server code (e.g. #lib/server/export-upload.ts) for a controller */
export async function apiCall<T>(promise: Promise<T>): Promise<T> {
	try {
		return await promise;
	} catch (e) {
		if (isHttpError(e)) throw new HttpError(e.status, e.body.message);
		throw e;
	}
}
