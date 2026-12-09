import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { isSupabaseConfigured } from '@/lib/payments';
import { checkAdminAuth } from '@/lib/admin-auth';
import { isUuid } from '@/lib/payments/service';
import { getAppUrl } from '@/lib/app-url';
import { couponShareUrl } from '@/lib/coupons';
import { sendCouponEmail } from '@/lib/notifications/email';
import { logNotification } from '@/lib/notifications/log';
import { readJsonObject } from '@/lib/utils';
import type { Coupon } from '@/types/database';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Envia o e-mail do cupom a UM endereço por vez (sem disparo em massa).
// Só aceita cupom ativo e dentro da validade: não faz sentido convidar com um cupom que não vale.
export async function POST(req: NextRequest) {
  if (!checkAdminAuth(req)) return NextResponse.json({ success: false, error: 'Não autorizado' }, { status: 401 });
  if (!isSupabaseConfigured()) return NextResponse.json({ success: false, error: 'Supabase não está configurado.' }, { status: 500 });

  try {
    const body = await readJsonObject(req);
    if (!body) return NextResponse.json({ success: false, error: 'Requisição inválida.' }, { status: 400 });
    const { couponId, to } = body;
    const email = typeof to === 'string' ? to.trim().toLowerCase() : '';

    if (typeof couponId !== 'string' || !isUuid(couponId)) {
      return NextResponse.json({ success: false, error: 'Cupom inválido.' }, { status: 400 });
    }
    if (!EMAIL_PATTERN.test(email)) {
      return NextResponse.json({ success: false, error: 'Informe um endereço de e-mail válido.' }, { status: 400 });
    }

    const { data: coupon, error } = await createAdminClient().from('coupons').select('*').eq('id', couponId).maybeSingle<Coupon>();
    if (error) return NextResponse.json({ success: false, error: error.message }, { status: 500 });
    if (!coupon) return NextResponse.json({ success: false, error: 'Cupom não encontrado.' }, { status: 404 });
    if (!coupon.is_active || (coupon.expires_at && Date.parse(coupon.expires_at) <= Date.now())) {
      return NextResponse.json({ success: false, error: 'Este cupom está pausado ou vencido. Ative-o antes de enviar.' }, { status: 409 });
    }

    const result = await sendCouponEmail({
      to: email,
      code: coupon.code,
      percentOff: coupon.percent_off,
      access: coupon.applies_to_access,
      expiresAt: coupon.expires_at,
      requiresDayBuyer: coupon.requires_day_buyer,
      link: couponShareUrl(getAppUrl(req.nextUrl.origin), coupon.code, 'email'),
    });
    if (!result.success) {
      return NextResponse.json({ success: false, error: result.error || 'Falha ao enviar o e-mail via Resend.' }, { status: 502 });
    }

    await logNotification({
      level: 'info',
      kind: 'coupon',
      message: `Cupom ${coupon.code} enviado por e-mail para ${email}${result.simulated ? ' (simulado: sem RESEND_API_KEY)' : ''}.`,
      email,
      meta: { couponId: coupon.id, code: coupon.code, resendId: result.id },
    });

    return NextResponse.json({
      success: true,
      message: result.simulated ? `Sem RESEND_API_KEY: e-mail simulado no console do servidor (${email}).` : `Cupom enviado para ${email}.`,
    });
  } catch (err) {
    return NextResponse.json({ success: false, error: err instanceof Error ? err.message : 'Erro inesperado no envio.' }, { status: 500 });
  }
}
