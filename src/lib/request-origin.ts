import { headers } from 'next/headers';
import { getAppUrl } from './app-url';

// URL pública a partir dos headers da requisição (atrás do proxy da Vercel).
// Serve para robots/sitemap, que não têm NextRequest: APP_URL continua tendo prioridade.
export async function appUrlFromHeaders() {
  const h = await headers();
  const host = h.get('x-forwarded-host') ?? h.get('host');
  const proto = h.get('x-forwarded-proto') ?? 'https';
  return getAppUrl(host ? `${proto}://${host}` : undefined);
}
