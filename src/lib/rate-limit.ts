import type { NextRequest } from 'next/server';

// Limite de tentativas por chave (IP, pedido...) em memória.
// Na Vercel cada instância tem a sua tabela, então o limite é aproximado: o objetivo é
// barrar força bruta e scripts, não contabilidade exata. Não precisa de Redis para um evento.
interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();
const MAX_KEYS = 5000;

function sweep(now: number) {
  if (buckets.size < MAX_KEYS) return;
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(key);
  }
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  /** segundos até liberar de novo (0 quando permitido) */
  retryAfter: number;
}

/** Conta uma tentativa para `key`; permite até `limit` por janela de `windowMs`. */
export function rateLimit(key: string, limit: number, windowMs: number): RateLimitResult {
  const now = Date.now();
  sweep(now);

  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, remaining: limit - 1, retryAfter: 0 };
  }

  bucket.count += 1;
  if (bucket.count > limit) {
    return { allowed: false, remaining: 0, retryAfter: Math.ceil((bucket.resetAt - now) / 1000) };
  }
  return { allowed: true, remaining: limit - bucket.count, retryAfter: 0 };
}

/** IP do cliente atrás do proxy da Vercel */
export function clientIp(req: NextRequest) {
  return (
    req.headers.get('x-real-ip') ||
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    'unknown'
  );
}

/** Resposta JSON 429 padrão */
export function tooManyRequests(result: RateLimitResult, message = 'Muitas tentativas. Aguarde um pouco e tente de novo.') {
  return Response.json(
    { success: false, error: message },
    { status: 429, headers: { 'Retry-After': String(result.retryAfter) } }
  );
}
