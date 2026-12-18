import { stackHandler, reportServerError } from "#lib/server/stack-reports.ts";
import { auth } from "#lib/server/auth.ts";
import { svelteKitHandler } from "better-auth/svelte-kit";
import { building } from "$app/env";
import { sequence, type Handle, type HandleServerError } from "@sveltejs/kit/hooks";
import { handleApiRequest } from "./api";
import { prisma } from "#lib/server/database.ts";
import { healthHandler } from "#lib/server/health.ts";
import { seoHandler } from "#lib/server/seo.ts";

const authHandler: Handle = async ({ event, resolve }) => {
	return svelteKitHandler({ event, resolve, auth, building });
};

const apiHandler: Handle = async ({ event, resolve }) => {
	if (event.url.pathname.startsWith("/api/")) {
		return handleApiRequest(event);
	}

	return resolve(event);
};
const sessionHandler: Handle = async ({ event, resolve }) => {
	const session = await auth.api.getSession({ headers: event.request.headers });
	event.locals.session = session?.session ?? null;
	event.locals.user = session?.user
		? await prisma.user.findUnique({
				where: { id: session.user.id },
				include: { memberships: { orderBy: { createdAt: "asc" } } },
			})
		: null;

	if (event.locals.session && event.locals.user) {
		await syncActiveOrganization(event.locals.session, event.locals.user);
	}

	// /s/<token>: share-link visitors without an account; access is checked per request there.
	// /_app/remote/: share-link visitors call remote functions too. Every remote function checks
	// access itself (authorize / readExport / requireShareGuest / …); a new one MUST do so as well.
	// /media/: HLS playlists, for guests too (`?share=<token>`); each route checks via readMedia.
	// /live/: SSE streams for live markers (guests too, `?share=<token>`) and for a share link's
	// guests (deleted link, a screening's playhead); each route checks access
	const publicPaths = [
		"/",
		/^\/auth\//,
		/^\/api\//,
		/^\/s\//,
		/^\/_app\/remote\//,
		/^\/media\//,
		/^\/live\//,
	];

	const isPublicPath = publicPaths.some((path) => {
		if (typeof path === "string") {
			return event.url.pathname === path;
		} else {
			return path.test(event.url.pathname);
		}
	});

	if (!isPublicPath && !event.locals.user) {
		return new Response(null, {
			status: 303,
			headers: { Location: "/auth/login?redirect=" + encodeURIComponent(event.url.pathname) },
		});
	}

	// /dashboard: where a new account creates its first organization (in the first-upload tutorial)
	const NO_ORG_PATHS = ["/dashboard", "/profile", "/guides", "/admin"];
	const allowedWithoutOrg =
		isPublicPath ||
		event.url.pathname.startsWith("/_app/") ||
		NO_ORG_PATHS.some(
			(path) => event.url.pathname == path || event.url.pathname.startsWith(path + "/"),
		);

	if (event.locals.user && event.locals.user.memberships.length === 0 && !allowedWithoutOrg) {
		return new Response(null, {
			status: 303,
			headers: { Location: "/dashboard" },
		});
	}

	return resolve(event);
};
/**
 * Makes sure a user with memberships always has an active organization: falls back to the
 * one they used last, then to their oldest membership. Also remembers the active one for next time.
 */
async function syncActiveOrganization(
	session: NonNullable<App.Locals["session"]>,
	user: NonNullable<App.Locals["user"]>,
) {
	const isMember = (id: string | null | undefined) =>
		!!id && user.memberships.some((m) => m.organizationId === id);

	let activeId = isMember(session.activeOrganizationId) ? session.activeOrganizationId! : null;

	if (!activeId && user.memberships.length > 0) {
		activeId = isMember(user.lastActiveOrganizationId)
			? user.lastActiveOrganizationId!
			: user.memberships[0].organizationId;
	}

	if (activeId !== (session.activeOrganizationId ?? null)) {
		await prisma.session.update({
			where: { id: session.id },
			data: { activeOrganizationId: activeId },
		});
		session.activeOrganizationId = activeId;
	}

	if (activeId && activeId !== user.lastActiveOrganizationId) {
		await prisma.user.update({
			where: { id: user.id },
			data: { lastActiveOrganizationId: activeId },
		});
		user.lastActiveOrganizationId = activeId;
	}
}

export const handle = sequence(
	healthHandler,
	stackHandler,
	seoHandler,
	authHandler,
	sessionHandler,
	apiHandler,
);

export const handleError: HandleServerError = ({ kind, error }) => {
	if (kind === "unknown") {
		console.error(error);
		reportServerError(error);
	}
};
