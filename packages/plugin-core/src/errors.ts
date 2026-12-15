/**
 * The server's answer when the user's role doesn't include the plugins (Reviewer): the body of an
 * API error carries the error's name.
 */
export const isPluginRoleError = (err: unknown) =>
	typeof err === "object" && err !== null && "name" in err && err.name === "PluginRoleError";

function messageText(value: unknown): string | undefined {
	if (typeof value === "number") return String(value);
	if (typeof value !== "string") return;
	const text = value.trim();
	if (text && text !== "[object Object]") return text;
}

// Bridges throw Errors, API calls throw the response body.
function serverMessage(err: unknown) {
	if (!err || typeof err !== "object") return messageText(err);
	const body = err as Record<string, unknown>;
	return (
		messageText(body.message) ?? messageText(body.error_description) ?? messageText(body.error)
	);
}

export function errorMessage(err: unknown) {
	return serverMessage(err) ?? "Something went wrong. No error details were provided.";
}

// The API client replaces an empty response body with {} after the error interceptors run.
// Keep structured PostPin errors intact so the UI can still recognise PluginRoleError.
export function apiResponseError(err: unknown, response?: Response, request?: Request) {
	if (!response || response.ok || isPluginRoleError(err)) return err;
	const html = response.headers.get("content-type")?.includes("text/html");
	if (!html && serverMessage(err)) return err;

	if (request?.url.endsWith("/complete-upload")) {
		if (response.status === 403) {
			return new Error(
				"The server refused to finish the upload (HTTP 403). Try uploading the video in the PostPin web app.",
			);
		}
		return new Error(`The upload could not be completed (HTTP ${response.status}).`);
	}
	return new Error(`The server rejected the request (HTTP ${response.status}).`);
}
