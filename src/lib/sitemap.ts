import type { MetadataRoute } from 'next'
import { ALL_CITIES, CITY_SERVICES, CITY_SERVICE_CITIES } from '@/lib/city-data'
import { ALL_SERVICE_AREA_SLUGS } from '@/lib/service-areas-data'

const BASE_URL = 'https://absolutepestservices.com'

const CORE_PAGES = [
  { path: '/', priority: 1.0, changeFrequency: 'weekly' as const },
  { path: '/about', priority: 0.7, changeFrequency: 'monthly' as const },
  { path: '/contact', priority: 0.8, changeFrequency: 'monthly' as const },
  { path: '/wildlife-control', priority: 0.9, changeFrequency: 'monthly' as const },
  { path: '/bed-bug-treatment', priority: 0.9, changeFrequency: 'monthly' as const },
  { path: '/termite-treatment', priority: 0.9, changeFrequency: 'monthly' as const },
  { path: '/bat-removal', priority: 0.9, changeFrequency: 'monthly' as const },
  { path: '/wasp-removal', priority: 0.9, changeFrequency: 'monthly' as const },
  { path: '/bed-bugs', priority: 0.8, changeFrequency: 'monthly' as const },
  { path: '/termites', priority: 0.8, changeFrequency: 'monthly' as const },
  { path: '/wildlife', priority: 0.8, changeFrequency: 'monthly' as const },
  { path: '/rodents', priority: 0.8, changeFrequency: 'monthly' as const },
  { path: '/service-areas', priority: 0.9, changeFrequency: 'monthly' as const },
  { path: '/blog', priority: 0.7, changeFrequency: 'weekly' as const },
  { path: '/request-service', priority: 0.8, changeFrequency: 'monthly' as const },
  { path: '/pest-control', priority: 0.9, changeFrequency: 'monthly' as const },
  { path: '/summer-pest-special', priority: 0.9, changeFrequency: 'monthly' as const },
  { path: '/carpenter-bee-treatment', priority: 0.8, changeFrequency: 'monthly' as const },
  { path: '/carpenter-bee-control', priority: 0.7, changeFrequency: 'monthly' as const },
  { path: '/carpenter-bees', priority: 0.7, changeFrequency: 'monthly' as const },
  { path: '/blog/carpenter-bee-season-pa-de', priority: 0.7, changeFrequency: 'monthly' as const },
]

export interface PublishedSitemapPost {
  slug: string
  updated_at: Date | string | null
}

function parseLastModified(value: Date | string | null): Date | undefined {
  if (!value) return undefined
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? undefined : date
}

export function buildSitemap(
  publishedPosts: PublishedSitemapPost[] = [],
): MetadataRoute.Sitemap {
  const pages: MetadataRoute.Sitemap = CORE_PAGES.map(({ path, ...metadata }) => ({
    url: `${BASE_URL}${path}`,
    ...metadata,
  }))

  pages.push(
    ...ALL_CITIES.map((city) => ({
      url: `${BASE_URL}/service-areas/${city.slug}`,
      changeFrequency: 'monthly' as const,
      priority: 0.8,
    })),
  )

  const additionalAreaSlugs = ALL_SERVICE_AREA_SLUGS.filter(
    (slug) => !ALL_CITIES.some((city) => city.slug === slug),
  )
  pages.push(
    ...additionalAreaSlugs.map((slug) => ({
      url: `${BASE_URL}/service-areas/${slug}`,
      changeFrequency: 'weekly' as const,
      priority: slug.includes('county') ? 0.85 : 0.75,
    })),
  )

  pages.push(
    ...CITY_SERVICES.flatMap((service) =>
      CITY_SERVICE_CITIES.map((city) => ({
        url: `${BASE_URL}/city-services/${service.slug}-${city.cityServiceSlug}`,
        changeFrequency: 'monthly' as const,
        priority: 0.7,
      })),
    ),
    ...CITY_SERVICES.flatMap((service) =>
      CITY_SERVICE_CITIES.map((city) => ({
        url: `${BASE_URL}/${service.slug}/${city.slug}`,
        changeFrequency: 'monthly' as const,
        priority: 0.85,
      })),
    ),
  )

  const uniquePages = new Map(pages.map((page) => [page.url, page]))
  for (const post of publishedPosts) {
    const slug = post.slug.trim()
    if (!slug || slug.includes('/') || slug === '.' || slug === '..') continue

    const url = `${BASE_URL}/blog/${encodeURIComponent(slug)}`
    if (uniquePages.has(url)) continue

    const lastModified = parseLastModified(post.updated_at)
    uniquePages.set(url, {
      url,
      changeFrequency: 'monthly',
      priority: 0.6,
      ...(lastModified ? { lastModified } : {}),
    })
  }

  return [...uniquePages.values()]
}
