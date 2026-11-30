import type { MetadataRoute } from 'next';
import { getAppUrl } from '@/lib/app-url';

export default function sitemap(): MetadataRoute.Sitemap {
  return [{ url: `${getAppUrl()}/`, changeFrequency: 'weekly', priority: 1 }];
}
