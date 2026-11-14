import type { MetadataRoute } from 'next'
import { sql } from '@/lib/db'
import { buildSitemap, type PublishedSitemapPost } from '@/lib/sitemap'

// Include newly published blog content without requiring a deployment.
export const revalidate = 3600

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  try {
    const posts = await sql`
      SELECT slug, updated_at
      FROM blog_posts
      WHERE is_published = true
      ORDER BY updated_at DESC
      LIMIT 49800
    `

    return buildSitemap(posts as PublishedSitemapPost[])
  } catch (error) {
    console.error('[sitemap] Failed to load published blog posts:', error)
    return buildSitemap()
  }
}
