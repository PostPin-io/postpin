import type { Handle } from "@sveltejs/kit/hooks";
import { LANDING_PAGE, SEO_INDEXING } from "$app/env/private";

interface SeoOptions {
	/** SEO_INDEXING: search engines may index this instance (postpin.io). Off for self-hosters. */
	indexing: boolean;
	/** LANDING_PAGE: / is the landing page instead of a redirect to the login */
	landingPage: boolean;
}

/**
 * `/robots.txt`, `/sitemap.xml` and the `X-Robots-Tag` header. Runs before the session, so both
 * files need no database and never redirect to the login.
 *
 * With indexing on, only the pages in the sitemap (the landing page) may be indexed. Everything
 * else gets `noindex`: share links, the login and the app behind it. Crawlers may still fetch the
 * pages (except API and media), otherwise they never see the header and index a leaked share link
 * by its URL alone.
 *
 * With indexing off (the default, self-hosted), robots.txt disallows everything and every
 * response carries `noindex`, for crawlers that ignore robots.txt.
 */
export function createSeoHandler({ indexing, landingPage }: SeoOptions): Handle {
	const indexable = new Set(indexing && landingPage ? ["/"] : []);

	return async ({ event, resolve }) => {
		const { pathname, origin } = event.url;

		if (pathname === "/robots.txt") {
			const lines = indexing
				? [
						"User-agent: *",
						"Disallow: /api/",
						"Disallow: /media/",
						"Disallow: /live/",
						"Disallow: /_app/remote/",
						"",
						`Sitemap: ${origin}/sitemap.xml`,
					]
				: ["User-agent: *", "Disallow: /"];
			return new Response(lines.join("\n") + "\n", {
				headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "max-age=3600" },
			});
		}

		if (pathname === "/sitemap.xml") {
			if (!indexing) return new Response("Not found", { status: 404 });
			const urls = [...indexable].map((path) => `\t<url><loc>${origin}${path}</loc></url>`);
			const xml = [
				`<?xml version="1.0" encoding="UTF-8"?>`,
				`<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">`,
				...urls,
				`</urlset>`,
			].join("\n");
			return new Response(xml + "\n", {
				headers: {
					"content-type": "application/xml; charset=utf-8",
					"cache-control": "max-age=3600",
				},
			});
		}

		const response = await resolve(event);
		if (indexable.has(pathname)) return response;
		try {
			response.headers.set("x-robots-tag", "noindex, nofollow");
			return response;
		} catch {
			// immutable headers (e.g. a Response.redirect): copy the response
			const copy = new Response(response.body, response);
			copy.headers.set("x-robots-tag", "noindex, nofollow");
			return copy;
		}
	};
}

export const seoHandler = createSeoHandler({
	indexing: !!SEO_INDEXING,
	landingPage: !!LANDING_PAGE,
});
