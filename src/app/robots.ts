import type { MetadataRoute } from 'next';
import { getAppUrl } from '@/lib/app-url';

// Só a landing deve ser indexada. Pedidos, admin e APIs ficam fora dos buscadores.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: ['/admin', '/pedido', '/pagamento', '/api', '/unsubscribe'],
    },
    sitemap: `${getAppUrl()}/sitemap.xml`,
  };
}
