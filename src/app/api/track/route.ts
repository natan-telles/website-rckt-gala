import { NextRequest, userAgent } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { isSupabaseConfigured } from '@/lib/payments';
import { isUuid } from '@/lib/payments/service';
import { clientIp, rateLimit } from '@/lib/rate-limit';
import { EMPTY_GEO, geoFromHeaders } from '@/lib/geo';
import { referrerHost } from '@/lib/traffic-source';
import type { TrackPageViewInput } from '@/types/database';

// Contagem de acessos. Sempre responde 204: o browser dispara e esquece, e uma falha aqui
// nunca pode virar erro visível para o visitante. Nada de IP nem user agent no banco;
// cidade/UF só entram quando o visitante aceitou cookies (consent = true).
// Limite por IP alto de propósito: no salão do evento centenas de convidados saem pelo
// mesmo IP (Wi-Fi/CGNAT). O upsert por sessão×página×dia já impede inflar a contagem.
const IP_ATTEMPTS = 600;
const SESSION_ATTEMPTS = 30;
const WINDOW_MS = 10 * 60 * 1000;
const MAX_PATH = 120;
const MAX_SOURCE = 60;
const MAX_REFERRER = 500;
const PRINTABLE_ASCII_RE = /^[\x20-\x7e]+$/;

// Só caminhos que o site serve entram no ranking; o resto (404, URL forjada) é ignorado.
const KNOWN_PATHS = new Set(['/', '/votar', '/pagamento/retorno', '/unsubscribe', '/pedido/:id']);

const noContent = () => new Response(null, { status: 204 });

// Caminho normalizado: sem query/hash, sem barra final, /pedido/<uuid> vira /pedido/:id.
// null = não registra (admin, caminho malformado ou pedido com id inválido).
function normalizePath(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.startsWith('/') || raw.length > MAX_PATH) return null;
  if (!PRINTABLE_ASCII_RE.test(raw) || raw.includes('?') || raw.includes('#') || raw.startsWith('//')) return null;

  const path = raw.length > 1 ? raw.replace(/\/+$/, '') : raw;
  const order = path.match(/^\/pedido\/([^/]+)$/);
  if (order) return isUuid(order[1]) ? '/pedido/:id' : null;
  return KNOWN_PATHS.has(path) ? path : null;
}

export async function POST(req: NextRequest) {
  if (!isSupabaseConfigured()) return noContent();
  if (!rateLimit(`track:${clientIp(req)}`, IP_ATTEMPTS, WINDOW_MS).allowed) return noContent();
  if (userAgent(req).isBot) return noContent();

  try {
    const body = (await req.json()) as Partial<TrackPageViewInput>;
    const sessionId = typeof body.sessionId === 'string' && isUuid(body.sessionId) ? body.sessionId : null;
    const path = normalizePath(body.path);
    if (!sessionId || !path) return noContent();
    if (!rateLimit(`track:s:${sessionId}`, SESSION_ATTEMPTS, WINDOW_MS).allowed) return noContent();

    const rawSource = typeof body.source === 'string' ? body.source.trim().slice(0, MAX_SOURCE) : '';
    const source = rawSource && PRINTABLE_ASCII_RE.test(rawSource) ? rawSource : 'direct';
    const referrer = typeof body.referrer === 'string' && body.referrer.length <= MAX_REFERRER ? body.referrer : null;
    const ownHost = req.headers.get('x-forwarded-host') ?? req.headers.get('host');
    const geo = body.consent === true ? geoFromHeaders(req) : EMPTY_GEO;

    const { error } = await createAdminClient().rpc('track_page_view', {
      p_session_id: sessionId,
      p_path: path,
      p_source: source,
      p_referrer_host: referrerHost(referrer, ownHost),
      p_country: geo.country,
      p_region: geo.region,
      p_city: geo.city,
      p_count_hit: body.countHit !== false,
    });
    if (error) console.error('[ACESSOS] Falha ao registrar visita:', error.message);
  } catch (err) {
    console.error('[ACESSOS] Erro inesperado:', err);
  }
  return noContent();
}
