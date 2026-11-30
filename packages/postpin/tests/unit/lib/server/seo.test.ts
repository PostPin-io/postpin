import { describe, expect, it, vi } from "vitest";

vi.mock("$app/env/private", () => ({ LANDING_PAGE: false, SEO_INDEXING: false }));

const { createSeoHandler } = await import("#lib/server/seo.ts");

async function run(
	options: { indexing: boolean; landingPage: boolean },
	path: string,
	page: () => Response = () => new Response("page"),
) {
	const handle = createSeoHandler(options);
	const resolve = vi.fn(async () => page());
	const event = { url: new URL(path, "https://postpin.example") };
	const res = await handle({ event, resolve } as never);
	return { res, resolve };
}

const cloud = { indexing: true, landingPage: true };
const selfHosted = { indexing: false, landingPage: false };

describe("self-hosted (indexing off)", () => {
	it("robots.txt disallows everything", async () => {
		const { res, resolve } = await run(selfHosted, "/robots.txt");
		expect(resolve).not.toHaveBeenCalled();
		expect(res.headers.get("content-type")).toContain("text/plain");
		expect(await res.text()).toBe("User-agent: *\nDisallow: /\n");
	});

	it("has no sitemap", async () => {
		const { res } = await run(selfHosted, "/sitemap.xml");
		expect(res.status).toBe(404);
	});

	it("sends noindex on every page, the root too", async () => {
		for (const path of ["/", "/auth/login", "/s/abc"]) {
			const { res } = await run(selfHosted, path);
			expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
		}
	});

	it("also with the landing page on", async () => {
		const { res } = await run({ indexing: false, landingPage: true }, "/");
		expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
	});
});

describe("cloud (indexing on)", () => {
	it("robots.txt allows the pages and points to the sitemap", async () => {
		const { res } = await run(cloud, "/robots.txt");
		const text = await res.text();
		expect(text).not.toMatch(/^Disallow: \/$/m);
		expect(text).toMatch(/^Disallow: \/api\/$/m);
		expect(text).toContain("Sitemap: https://postpin.example/sitemap.xml");
	});

	it("the sitemap lists the landing page", async () => {
		const { res, resolve } = await run(cloud, "/sitemap.xml");
		expect(resolve).not.toHaveBeenCalled();
		expect(res.headers.get("content-type")).toContain("application/xml");
		expect(await res.text()).toContain("<loc>https://postpin.example/</loc>");
	});

	it("the landing page may be indexed", async () => {
		const { res } = await run(cloud, "/");
		expect(res.headers.get("x-robots-tag")).toBeNull();
	});

	it("share links, the login and the app may not", async () => {
		for (const path of ["/s/abc", "/auth/login", "/projects/abc", "/live/shares/abc"]) {
			const { res } = await run(cloud, path);
			expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
		}
	});

	it("without the landing page nothing is indexable", async () => {
		const { res } = await run({ indexing: true, landingPage: false }, "/");
		expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
		const sitemap = await run({ indexing: true, landingPage: false }, "/sitemap.xml");
		expect(await sitemap.res.text()).not.toContain("<loc>");
	});
});

it("copies responses with immutable headers", async () => {
	const { res } = await run(cloud, "/s/abc", () =>
		Response.redirect("https://postpin.example/auth/login", 303),
	);
	expect(res.status).toBe(303);
	expect(res.headers.get("location")).toBe("https://postpin.example/auth/login");
	expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
});
