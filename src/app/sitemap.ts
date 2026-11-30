import type { MetadataRoute } from 'next';
import { appUrlFromHeaders } from '@/lib/request-origin';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  return [{ url: `${await appUrlFromHeaders()}/`, changeFrequency: 'weekly', priority: 1 }];
}
