<script lang="ts">
	import { page } from "$app/state";
	import PageMeta from "#lib/components/layout/PageMeta.svelte";
	import LandingPage from "#lib/components/landing/LandingPage.svelte";

	const description =
		"Video review for post-production. Upload a cut from your editing software, collect frame-accurate notes from your team and clients, and pull them into your timeline as markers.";

	// Structured data for search engines: the site's name and what PostPin is. "<" is escaped so
	// the JSON can never close the script tag (and "</" is split so it doesn't close this one).
	const json = $derived(
		JSON.stringify({
			"@context": "https://schema.org",
			"@graph": [
				{
					"@type": "WebSite",
					name: "PostPin",
					url: `${page.url.origin}/`,
				},
				{
					"@type": "SoftwareApplication",
					name: "PostPin",
					url: `${page.url.origin}/`,
					description,
					applicationCategory: "MultimediaApplication",
					operatingSystem: "Web, macOS, Windows",
					image: `${page.url.origin}/landing/social.jpg`,
					offers: { "@type": "Offer", price: "0", priceCurrency: "EUR" },
				},
			],
		}).replaceAll("<", "\\u003c"),
	);
	const structuredData = $derived(`<script type="application/ld+json">${json}<${"/"}script>`);
</script>

<PageMeta
	title="Video review for post-production"
	brandFirst
	{description}
	image={{
		src: "/landing/social.jpg",
		width: 1200,
		height: 630,
		alt: "PostPin: from your timeline to your client and back",
	}}
	canonical
/>
<svelte:head>
	<!-- eslint-disable-next-line svelte/no-at-html-tags -->
	{@html structuredData}
</svelte:head>

<LandingPage />
