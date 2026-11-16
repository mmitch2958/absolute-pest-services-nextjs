import assert from 'node:assert/strict'
import test from 'node:test'
import { buildSitemap } from '../src/lib/sitemap'

const urls = (posts: Parameters<typeof buildSitemap>[0] = []) =>
  buildSitemap(posts).map((entry) => entry.url)

test('includes indexable public carpenter-bee pages and article', () => {
  const sitemapUrls = urls()

  for (const path of [
    '/carpenter-bee-treatment',
    '/carpenter-bee-control',
    '/carpenter-bees',
    '/blog/carpenter-bee-season-pa-de',
  ]) {
    assert.ok(sitemapUrls.includes(`https://absolutepestservices.com${path}`), path)
  }
})

test('includes database posts with their true update timestamp', () => {
  const updatedAt = '2026-11-14T12:30:00.000Z'
  const sitemap = buildSitemap([{ slug: 'fall-pest-guide', updated_at: updatedAt }])
  const post = sitemap.find((entry) => entry.url.endsWith('/blog/fall-pest-guide'))

  assert.ok(post)
  const lastModified = post.lastModified
  assert.ok(lastModified)
  assert.equal(
    lastModified instanceof Date ? lastModified.toISOString() : new Date(lastModified).toISOString(),
    updatedAt,
  )
})

test('does not create duplicate URLs or include malformed post slugs', () => {
  const sitemap = buildSitemap([
    { slug: 'carpenter-bee-season-pa-de', updated_at: null },
    { slug: 'bad/slug', updated_at: null },
    { slug: '..', updated_at: null },
  ])
  const sitemapUrls = sitemap.map((entry) => entry.url)

  assert.equal(
    sitemapUrls.filter((url) => url.endsWith('/blog/carpenter-bee-season-pa-de')).length,
    1,
  )
  assert.ok(!sitemapUrls.some((url) => url.includes('bad%2Fslug')))
  assert.ok(!sitemapUrls.some((url) => url.endsWith('/blog/..')))
  assert.equal(new Set(sitemapUrls).size, sitemapUrls.length)
})

test('excludes private and noindex paths and makes no false static lastmod claims', () => {
  const sitemap = buildSitemap()
  const sitemapUrls = sitemap.map((entry) => entry.url)

  assert.ok(!sitemapUrls.some((url) => /\/(admin|field|invoice|api)\//.test(url)))
  assert.ok(!sitemapUrls.includes('https://absolutepestservices.com/privacy-policy'))
  assert.ok(sitemap.every((entry) => !entry.lastModified))
})
