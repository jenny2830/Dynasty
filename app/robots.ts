import type { MetadataRoute } from 'next'

/** The marketing site is public. This app host is not for indexing. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      disallow: '/',
    },
  }
}
