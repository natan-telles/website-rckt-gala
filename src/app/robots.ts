import type { MetadataRoute } from 'next';
import { appUrlFromHeaders } from '@/lib/request-origin';

// Só a landing deve ser indexada. Pedidos, admin e APIs ficam fora dos buscadores.
export default async function robots(): Promise<MetadataRoute.Robots> {
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: ['/admin', '/pedido', '/pagamento', '/api', '/unsubscribe'],
    },
    sitemap: `${await appUrlFromHeaders()}/sitemap.xml`,
  };
}
