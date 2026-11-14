# Crawlability and Indexation Design

## Goal

Make the production sitemap accurately expose the public pages that can be indexed, including published blog posts, without advertising private or `noindex` routes.

## Findings

- Production `robots.txt` and `sitemap.xml` both return HTTP 200.
- The robots rules allow public pages and disallow admin, field, invoice, and API paths.
- The sitemap has 162 unique URLs, but omits three public carpenter-bee pages, the standalone carpenter-bee article, and database-published blog posts.
- Every sitemap `lastmod` value is from March 25–28, 2026, despite newer blog records having an `updated_at` timestamp.
- `/privacy-policy` is intentionally marked `noindex` and should stay out of the sitemap.

## Design

Keep the existing `/sitemap.xml` route and canonical domain. Build its static entries from the current route data, add the missing public pages, and query only published blog posts. Use each post's `updated_at` as `lastmod`; omit `lastmod` for static pages without a reliable content timestamp rather than emitting stale or generated dates. Ignore invalid or duplicate blog slugs.

Keep robots rules unchanged so private invoice and operational routes remain blocked from crawlers. If the blog query fails, log the error and return the complete static sitemap rather than making the whole sitemap unavailable. Revalidate the sitemap hourly so CMS changes appear without a deployment.

## Verification

Add pure sitemap tests for required public paths, published post URLs and update timestamps, deduplication, malformed slugs, and exclusion of private/noindex routes. Then run the tests and TypeScript check, restart the application, and verify the preview sitemap response.
