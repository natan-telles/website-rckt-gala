import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { isSupabaseConfigured } from '@/lib/payments';
import { checkAdminAuth } from '@/lib/admin-auth';
import { isUuid } from '@/lib/payments/service';
import { getAppUrl } from '@/lib/app-url';
import { couponShareUrl, couponWhatsAppText, isValidCouponCode, normalizeCouponCode } from '@/lib/coupons';
import { readJsonObject } from '@/lib/utils';
import type { Coupon } from '@/types/database';

interface CouponInput {
  code?: unknown;
  percent_off?: unknown;
  is_active?: unknown;
  applies_to_access?: unknown;
  expires_at?: unknown;
  max_uses?: unknown;
  requires_day_buyer?: unknown;
}

export interface AdminCoupon extends Coupon {
  uses: number;                    // pedidos pagos + pendentes com reserva viva (o que conta no limite)
  discount_granted_cents: number;  // soma do desconto só dos pedidos pagos
  expired: boolean;                // validade já passou
  exhausted: boolean;              // usos >= limite de usos
  share_url: string;               // /?cupom=CODIGO&utm_source=link#ingressos
  whatsapp_text: string;           // mensagem pronta (já com o link do WhatsApp)
}

// Data/hora ISO 8601 com fuso (o painel envia toISOString()). Date.parse sozinho aceita lixo como "1".
const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/;

// Valida e normaliza os campos enviados pelo painel (partial = edição)
function parseInput(body: CouponInput, partial: boolean) {
  const updates: Record<string, string | number | boolean | null> = {};
  const errors: string[] = [];
  const has = (key: keyof CouponInput) => body[key] !== undefined;
  const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
  const isEmpty = (v: unknown) => v === null || v === '';

  if (!partial || has('code')) {
    const code = normalizeCouponCode(body.code);
    if (!isValidCouponCode(code)) errors.push('Código inválido: de 3 a 40 caracteres, só letras, números, _ e -.');
    else updates.code = code;
  }
  if (!partial || has('percent_off')) {
    if (!isInt(body.percent_off) || body.percent_off < 1 || body.percent_off > 90) errors.push('Desconto deve ser um número inteiro de 1 a 90 (%).');
    else updates.percent_off = body.percent_off;
  }
  if (has('is_active')) {
    if (typeof body.is_active !== 'boolean') errors.push('Status inválido.');
    else updates.is_active = body.is_active;
  }
  if (has('requires_day_buyer')) {
    if (typeof body.requires_day_buyer !== 'boolean') errors.push('Opção "só quem comprou o Rocket Day" inválida.');
    else updates.requires_day_buyer = body.requires_day_buyer;
  }
  if (has('applies_to_access')) {
    if (isEmpty(body.applies_to_access)) updates.applies_to_access = null;
    else if (!['gala', 'day', 'both'].includes(body.applies_to_access as string)) errors.push('Escopo inválido.');
    else updates.applies_to_access = body.applies_to_access as string;
  }
  if (has('expires_at')) {
    if (isEmpty(body.expires_at)) updates.expires_at = null;
    else if (typeof body.expires_at !== 'string' || !ISO_DATE.test(body.expires_at) || Number.isNaN(Date.parse(body.expires_at))) errors.push('Validade inválida.');
    else updates.expires_at = new Date(body.expires_at).toISOString(); // sempre ISO canônico: o Postgres nunca recebe texto estranho
  }
  if (has('max_uses')) {
    if (isEmpty(body.max_uses)) updates.max_uses = null;
    else if (!isInt(body.max_uses) || body.max_uses < 1) errors.push('Limite de usos deve ser 1 ou mais (vazio = sem limite).');
    else updates.max_uses = body.max_uses;
  }

  return { updates, errors };
}

function dbErrorMessage(error: { code?: string; message: string }) {
  if (error.code === '23505') return 'Já existe um cupom com esse código.';
  return error.message;
}

export async function GET(req: NextRequest) {
  if (!checkAdminAuth(req)) return NextResponse.json({ success: false, error: 'Não autorizado' }, { status: 401 });
  if (!isSupabaseConfigured()) return NextResponse.json({ success: false, error: 'Supabase não está configurado.' }, { status: 500 });

  try {
    const supabase = createAdminClient();
    const [couponsRes, ordersRes] = await Promise.all([
      supabase.from('coupons').select('*').order('created_at', { ascending: true }).returns<Coupon[]>(),
      supabase.from('orders').select('coupon_id, status, reserved_until, discount_cents').not('coupon_id', 'is', null).in('status', ['paid', 'pending']),
    ]);
    const error = couponsRes.error || ordersRes.error;
    if (error) {
      // Mesma dica das outras rotas do painel quando a migração ainda não rodou no banco
      const hint = /coupons|coupon_id|discount_cents/.test(error.message) ? ' Rode a migração supabase/migrations/2026-12-08-cupom.rckt_gala.sql no SQL Editor.' : '';
      return NextResponse.json({ success: false, error: error.message + hint }, { status: 500 });
    }

    // Mesma regra do banco (coupon_uses): pago ou pendente com reserva viva. Desconto concedido = só pagos.
    const now = Date.now();
    const totals = new Map<string, { uses: number; discount: number }>();
    for (const o of ordersRes.data ?? []) {
      if (!o.coupon_id) continue;
      const entry = totals.get(o.coupon_id) ?? { uses: 0, discount: 0 };
      if (o.status === 'paid') {
        entry.uses += 1;
        entry.discount += o.discount_cents;
      } else if (o.reserved_until && Date.parse(o.reserved_until) > now) {
        entry.uses += 1;
      }
      totals.set(o.coupon_id, entry);
    }

    const appUrl = getAppUrl(req.nextUrl.origin);
    const data: AdminCoupon[] = (couponsRes.data ?? []).map((c) => {
      const t = totals.get(c.id) ?? { uses: 0, discount: 0 };
      return {
        ...c,
        uses: t.uses,
        discount_granted_cents: t.discount,
        expired: c.expires_at ? Date.parse(c.expires_at) <= now : false,
        exhausted: c.max_uses !== null && t.uses >= c.max_uses,
        share_url: couponShareUrl(appUrl, c.code, 'link'),
        whatsapp_text: couponWhatsAppText(appUrl, c.code, c.percent_off, c.requires_day_buyer),
      };
    });

    return NextResponse.json({ success: true, data });
  } catch (err) {
    return NextResponse.json({ success: false, error: err instanceof Error ? err.message : 'Erro ao listar' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  if (!checkAdminAuth(req)) return NextResponse.json({ success: false, error: 'Não autorizado' }, { status: 401 });
  if (!isSupabaseConfigured()) return NextResponse.json({ success: false, error: 'Supabase não está configurado.' }, { status: 500 });

  try {
    const body = await readJsonObject(req);
    if (!body) return NextResponse.json({ success: false, error: 'Requisição inválida.' }, { status: 400 });
    const { updates, errors } = parseInput(body as CouponInput, false);
    if (errors.length) return NextResponse.json({ success: false, error: errors.join(' ') }, { status: 400 });
    const { data, error } = await createAdminClient().from('coupons').insert(updates).select('*').single();
    if (error) return NextResponse.json({ success: false, error: dbErrorMessage(error) }, { status: 400 });
    return NextResponse.json({ success: true, data });
  } catch (err) {
    return NextResponse.json({ success: false, error: err instanceof Error ? err.message : 'Erro ao criar' }, { status: 500 });
  }
}

// Renomear o código ou mudar o percentual é um PATCH na própria linha: pedidos pendentes mantêm o
// valor já cobrado e os pagos mantêm o snapshot (coupon_code / discount_cents).
export async function PATCH(req: NextRequest) {
  if (!checkAdminAuth(req)) return NextResponse.json({ success: false, error: 'Não autorizado' }, { status: 401 });
  if (!isSupabaseConfigured()) return NextResponse.json({ success: false, error: 'Supabase não está configurado.' }, { status: 500 });

  try {
    const body = await readJsonObject(req);
    if (!body) return NextResponse.json({ success: false, error: 'Requisição inválida.' }, { status: 400 });
    const { id, ...rest } = body as CouponInput & { id?: string };
    if (!id || !isUuid(id)) return NextResponse.json({ success: false, error: 'Cupom inválido.' }, { status: 400 });
    const { updates, errors } = parseInput(rest, true);
    if (errors.length) return NextResponse.json({ success: false, error: errors.join(' ') }, { status: 400 });
    if (!Object.keys(updates).length) return NextResponse.json({ success: false, error: 'Nada para atualizar.' }, { status: 400 });
    const { data, error } = await createAdminClient().from('coupons').update(updates).eq('id', id).select('*').single();
    if (error) return NextResponse.json({ success: false, error: dbErrorMessage(error) }, { status: 400 });
    return NextResponse.json({ success: true, data });
  } catch (err) {
    return NextResponse.json({ success: false, error: err instanceof Error ? err.message : 'Erro ao atualizar' }, { status: 500 });
  }
}

// Excluir não apaga pedidos: orders.coupon_id vira NULL e o coupon_code gravado no pedido continua
export async function DELETE(req: NextRequest) {
  if (!checkAdminAuth(req)) return NextResponse.json({ success: false, error: 'Não autorizado' }, { status: 401 });
  if (!isSupabaseConfigured()) return NextResponse.json({ success: false, error: 'Supabase não está configurado.' }, { status: 500 });

  const id = req.nextUrl.searchParams.get('id') ?? '';
  if (!isUuid(id)) return NextResponse.json({ success: false, error: 'Cupom inválido.' }, { status: 400 });
  const { error } = await createAdminClient().from('coupons').delete().eq('id', id);
  if (error) return NextResponse.json({ success: false, error: dbErrorMessage(error) }, { status: 400 });
  return NextResponse.json({ success: true });
}
