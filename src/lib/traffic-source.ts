import { isValidCouponCode, normalizeCouponCode } from '@/lib/coupons';

// Origem do tráfego. O mesmo critério vale para orders.source (checkout) e page_views.source
// (tracking), assim o painel consegue cruzar visitas e pedidos por campanha.

/** Fonte pela URL atual: utm_source > source > src. 'direct' sem parâmetro (ou no servidor). */
export function readSource() {
  if (typeof window === 'undefined') return 'direct';
  const params = new URLSearchParams(window.location.search);
  return params.get('utm_source') || params.get('source') || params.get('src') || 'direct';
}

/**
 * Cupom pela URL (?cupom=CODIGO), já normalizado. null sem parâmetro, com formato inválido ou no servidor.
 * Lido no browser (como readSource) para a landing seguir estática: nada de useSearchParams/Suspense.
 */
export function readCouponParam(): string | null {
  if (typeof window === 'undefined') return null;
  const code = normalizeCouponCode(new URLSearchParams(window.location.search).get('cupom'));
  return isValidCouponCode(code) ? code : null;
}

const stripWww = (host: string) => host.toLowerCase().replace(/^www\./, '');

/** Só o hostname do referrer (sem www.); null quando vazio, inválido ou quando é o próprio site. */
export function referrerHost(referrer: string | null | undefined, ownHost: string | null | undefined): string | null {
  if (!referrer) return null;
  try {
    const host = stripWww(new URL(referrer).hostname);
    if (!host) return null;
    const own = ownHost ? stripWww(ownHost.split(':')[0]) : null;
    return own && host === own ? null : host;
  } catch {
    return null;
  }
}
