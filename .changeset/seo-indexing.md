---
"@postpin-io/postpin": minor
"@postpin-io/deploy": minor
---

**Search engines**: New `SEO_INDEXING` setting, off by default. Off, `/robots.txt` asks crawlers to stay away and every page is sent with `X-Robots-Tag: noindex`, so self-hosted instances stay out of search results. On (postpin.io), only the landing page may be indexed: it gets a sitemap at `/sitemap.xml`, a more descriptive title and structured data, while share links, the login and the app stay `noindex`. The earlier landing page versions under `/landing/1` to `/landing/4` are gone.
