import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { isSupabaseConfigured } from '@/lib/payments';
import { isUuid } from '@/lib/payments/service';
import { clientIp, rateLimit, tooManyRequests } from '@/lib/rate-limit';
import { COUPON_ERRORS, COUPON_RATE_LIMIT, couponRateKey, isValidCouponCode, normalizeCouponCode } from '@/lib/coupons';
import { readJsonObject } from '@/lib/utils';

export interface CouponQuote {
  discountCents: number;
  totalCents: number;
}

/** Prévia calculada pelo banco (coupon_preview): a tela só exibe, nunca recalcula */
export interface CouponValidation {
  code: string;
  percentOff: number;
  pix: CouponQuote;
  /** null quando o ingresso não aceita cartão */
  card: CouponQuote | null;
}

interface PreviewQuote {
  discount_cents: number;
  total_cents: number;
}

// Resultado da função SQL coupon_preview
interface PreviewResult {
  success: boolean;
  error?: string;
  code?: string;
  percent_off?: number;
  pix?: PreviewQuote;
  card?: PreviewQuote | null;
}

const EXTRA_ERRORS: Record<string, { status: number; message: string }> = {
  product_unavailable: { status: 409, message: 'Este ingresso não está mais à venda.' },
};

const toQuote = (quote: PreviewQuote): CouponQuote => ({ discountCents: quote.discount_cents, totalCents: quote.total_cents });

function fail(error: string, status: number, code?: string) {
  return NextResponse.json({ success: false, error, code }, { status, headers: { 'Cache-Control': 'no-store' } });
}

// Rota pública: confere um cupom para um ingresso e devolve os totais. O preço nunca vem do cliente.
// Inexistente, pausado e vencido têm a mesma mensagem; "não vale para este ingresso" e "esgotado" só
// aparecem para código que existe (aceito de propósito: o código é público e as tentativas têm limite).
export async function POST(req: NextRequest) {
  if (!isSupabaseConfigured()) {
    return fail('Cupom indisponível no modo de demonstração.', 503);
  }

  // Cada tentativa conta (inclusive código malformado). Limite folgado, balde próprio: o objetivo é frear
  // tentativa em massa de códigos, não proteger o código (público, e muita gente divide o mesmo IP).
  const limit = rateLimit(couponRateKey('validate', clientIp(req)), COUPON_RATE_LIMIT.attempts, COUPON_RATE_LIMIT.windowMs);
  if (!limit.allowed) return tooManyRequests(limit);

  try {
    // Corpo ausente, inválido ou "null" é erro do cliente (400), não falha do servidor
    const body = await readJsonObject(req);
    if (!body) return fail('Requisição inválida.', 400);

    const code = normalizeCouponCode(body.code);
    const productId = typeof body.productId === 'string' ? body.productId : '';

    if (!code) return fail('Digite o código do cupom.', 400);
    if (!productId || !isUuid(productId)) return fail('Escolha um ingresso.', 400);
    if (!isValidCouponCode(code)) return fail(COUPON_ERRORS.coupon_invalid.message, COUPON_ERRORS.coupon_invalid.status, 'coupon_invalid');

    // E-mail (opcional): só cupom exclusivo de quem comprou o Day o usa; a resposta nunca traz dados do pedido
    const email = typeof body.email === 'string' ? body.email.trim().slice(0, 254) : '';
    const { data, error } = await createAdminClient().rpc('coupon_preview', { p_code: code, p_product_id: productId, p_email: email || null });
    if (error) {
      console.error('Coupon validate RPC Error:', error.message);
      return fail('Não foi possível validar o cupom agora.', 500);
    }

    const result = data as PreviewResult | null;
    if (!result?.success || !result.code || result.percent_off === undefined || !result.pix) {
      const known = (result?.error && (COUPON_ERRORS[result.error] ?? EXTRA_ERRORS[result.error])) || {
        status: 500,
        message: 'Não foi possível validar o cupom agora.',
      };
      return fail(known.message, known.status, result?.error);
    }

    const validation: CouponValidation = {
      code: result.code,
      percentOff: result.percent_off,
      pix: toQuote(result.pix),
      card: result.card ? toQuote(result.card) : null,
    };
    return NextResponse.json({ success: true, data: validation }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('Coupon validate Error:', err);
    return fail('Não foi possível validar o cupom agora.', 500);
  }
}
