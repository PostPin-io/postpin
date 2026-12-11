import type { UploadRequest } from "../ipc/browser/PostPinDesktop";

/** The scheme the web app's "Upload with PostPin Desktop" links use */
export const LINK_SCHEME = "postpin";

const ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * Reads `postpin://upload?server=<origin>&project=<id>&timeline=<id>`; null for anything else.
 * Every part is optional: without them the user chooses. The link comes from any web page, so
 * only what looks like a server origin or an id is passed on.
 */
export function parseUploadLink(link: string | undefined): UploadRequest | null {
	if (!link) return null;
	let url: URL;
	try {
		url = new URL(link);
	} catch {
		return null;
	}
	if (url.protocol !== `${LINK_SCHEME}:` || url.hostname !== "upload") return null;

	const request: UploadRequest = {};
	const server = url.searchParams.get("server");
	if (server) {
		try {
			const origin = new URL(server);
			if (origin.protocol === "https:" || origin.protocol === "http:") {
				request.serverUrl = origin.origin;
			}
		} catch {
			// not a URL: the user's own server is meant
		}
	}
	const project = url.searchParams.get("project");
	const timeline = url.searchParams.get("timeline");
	// a timeline only together with its project
	if (project && timeline && ID.test(project) && ID.test(timeline)) {
		request.projectId = project;
		request.timelineId = timeline;
	}
	return request;
}

/** The link among a started app's arguments (Windows, Linux) */
export const linkInArgs = (argv: string[]) =>
	argv.find((arg) => arg.startsWith(`${LINK_SCHEME}://`));
