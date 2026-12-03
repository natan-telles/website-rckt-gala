import type { MetadataRoute } from 'next';
import { appUrlFromHeaders } from '@/lib/request-origin';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = await appUrlFromHeaders();
  return [
    { url: `${base}/`, changeFrequency: 'weekly', priority: 1 },
    { url: `${base}/votar`, changeFrequency: 'daily', priority: 0.8 },
  ];
}
