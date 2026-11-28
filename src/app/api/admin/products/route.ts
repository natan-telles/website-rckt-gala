import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { isSupabaseConfigured } from '@/lib/payments';
import { checkAdminAuth } from '@/lib/admin-auth';
import { isUuid } from '@/lib/payments/service';
import type { TicketProduct } from '@/types/database';

interface ProductInput {
  slug?: unknown;
  name?: unknown;
  description?: unknown;
  price_cents?: unknown;
  quantity?: unknown;
  access?: unknown;
  badge?: unknown;
  compare_price_cents?: unknown;
  card_price_cents?: unknown;
  sort_order?: unknown;
  is_active?: unknown;
  capacity?: unknown;
  sales_end_at?: unknown;
}

export interface AdminProduct extends TicketProduct {
  sold: number;      // ingressos pagos
  reserved: number;  // ingressos em Pix pendente (reserva válida)
  revenue_cents: number;
  available: boolean;
}

// Valida e normaliza os campos enviados pelo painel (partial = edição)
function parseInput(body: ProductInput, partial: boolean) {
  const updates: Record<string, string | number | boolean | null> = {};
  const errors: string[] = [];
  const has = (key: keyof ProductInput) => body[key] !== undefined;
  const isInt = (v: unknown) => typeof v === 'number' && Number.isInteger(v);
  const optionalText = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

  if (!partial || has('name')) {
    if (typeof body.name !== 'string' || !body.name.trim()) errors.push('Nome é obrigatório.');
    else updates.name = body.name.trim();
  }
  if (!partial || has('slug')) {
    const slug = typeof body.slug === 'string' ? body.slug.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '') : '';
    if (!slug) errors.push('Código (slug) é obrigatório: só letras, números, _ e -.');
    else updates.slug = slug;
  }
  if (has('description')) updates.description = optionalText(body.description);
  if (!partial || has('price_cents')) {
    if (!isInt(body.price_cents) || (body.price_cents as number) <= 0) errors.push('Preço deve ser maior que zero.');
    else updates.price_cents = body.price_cents as number;
  }
  if (!partial || has('quantity')) {
    if (!isInt(body.quantity) || (body.quantity as number) < 1) errors.push('Ingressos por compra deve ser 1 ou mais.');
    else updates.quantity = body.quantity as number;
  }
  if (!partial || has('access')) {
    if (!['gala', 'day', 'both'].includes(body.access as string)) errors.push('Acesso inválido.');
    else updates.access = body.access as string;
  }
  if (has('badge')) updates.badge = optionalText(body.badge)?.toUpperCase() ?? null;
  if (has('compare_price_cents')) {
    if (body.compare_price_cents === null || body.compare_price_cents === '') updates.compare_price_cents = null;
    else if (!isInt(body.compare_price_cents) || (body.compare_price_cents as number) <= 0) errors.push('Preço "de" inválido.');
    else updates.compare_price_cents = body.compare_price_cents as number;
  }
  if (has('card_price_cents')) {
    if (body.card_price_cents === null || body.card_price_cents === '') updates.card_price_cents = null;
    else if (!isInt(body.card_price_cents) || (body.card_price_cents as number) <= 0) errors.push('Preço no cartão inválido.');
    else updates.card_price_cents = body.card_price_cents as number;
  }
  if (has('sort_order')) {
    if (!isInt(body.sort_order)) errors.push('Ordem deve ser um número inteiro.');
    else updates.sort_order = body.sort_order as number;
  }
  if (has('is_active')) {
    if (typeof body.is_active !== 'boolean') errors.push('Status inválido.');
    else updates.is_active = body.is_active;
  }
  if (has('capacity')) {
    if (body.capacity === null || body.capacity === '') updates.capacity = null;
    else if (!isInt(body.capacity) || (body.capacity as number) < 0) errors.push('Limite deve ser zero ou mais (vazio = sem limite).');
    else updates.capacity = body.capacity as number;
  }
  if (has('sales_end_at')) {
    if (body.sales_end_at === null || body.sales_end_at === '') updates.sales_end_at = null;
    else if (typeof body.sales_end_at !== 'string' || Number.isNaN(Date.parse(body.sales_end_at))) errors.push('Data limite inválida.');
    else updates.sales_end_at = body.sales_end_at;
  }

  return { updates, errors };
}

function dbErrorMessage(error: { code?: string; message: string }) {
  if (error.code === '23505') return 'Já existe um ingresso com esse código (slug).';
  if (error.code === '23503') return 'Este ingresso já tem pedidos e não pode ser excluído. Desative-o.';
  return error.message;
}

export async function GET(req: NextRequest) {
  if (!checkAdminAuth(req)) return NextResponse.json({ success: false, error: 'Não autorizado' }, { status: 401 });
  if (!isSupabaseConfigured()) return NextResponse.json({ success: false, error: 'Supabase não está configurado.' }, { status: 500 });

  try {
    const supabase = createAdminClient();
    const [productsRes, ordersRes] = await Promise.all([
      supabase.from('ticket_products').select('*').order('sort_order', { ascending: true }).returns<TicketProduct[]>(),
      supabase.from('orders').select('product_id, status, reserved_until, quantity, amount_cents, paid_amount_cents').in('status', ['paid', 'pending']),
    ]);
    const error = productsRes.error || ordersRes.error;
    if (error) return NextResponse.json({ success: false, error: error.message }, { status: 500 });

    const now = Date.now();
    const counts = new Map<string, { sold: number; reserved: number; revenue: number }>();
    for (const o of ordersRes.data ?? []) {
      if (!o.product_id) continue;
      const entry = counts.get(o.product_id) ?? { sold: 0, reserved: 0, revenue: 0 };
      if (o.status === 'paid') {
        entry.sold += o.quantity;
        entry.revenue += o.paid_amount_cents ?? o.amount_cents;
      } else if (o.reserved_until && Date.parse(o.reserved_until) > now) {
        entry.reserved += o.quantity;
      }
      counts.set(o.product_id, entry);
    }

    const data: AdminProduct[] = (productsRes.data ?? []).map((p) => {
      const c = counts.get(p.id) ?? { sold: 0, reserved: 0, revenue: 0 };
      const closed = p.sales_end_at ? Date.parse(p.sales_end_at) <= now : false;
      const soldOut = p.capacity !== null && p.capacity - c.sold - c.reserved < p.quantity;
      return { ...p, sold: c.sold, reserved: c.reserved, revenue_cents: c.revenue, available: p.is_active && !closed && !soldOut };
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
    const { updates, errors } = parseInput((await req.json()) as ProductInput, false);
    if (errors.length) return NextResponse.json({ success: false, error: errors.join(' ') }, { status: 400 });
    const { data, error } = await createAdminClient().from('ticket_products').insert(updates).select('*').single();
    if (error) return NextResponse.json({ success: false, error: dbErrorMessage(error) }, { status: 400 });
    return NextResponse.json({ success: true, data });
  } catch (err) {
    return NextResponse.json({ success: false, error: err instanceof Error ? err.message : 'Erro ao criar' }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  if (!checkAdminAuth(req)) return NextResponse.json({ success: false, error: 'Não autorizado' }, { status: 401 });
  if (!isSupabaseConfigured()) return NextResponse.json({ success: false, error: 'Supabase não está configurado.' }, { status: 500 });

  try {
    const { id, ...rest } = (await req.json()) as ProductInput & { id?: string };
    if (!id || !isUuid(id)) return NextResponse.json({ success: false, error: 'Ingresso inválido.' }, { status: 400 });
    const { updates, errors } = parseInput(rest, true);
    if (errors.length) return NextResponse.json({ success: false, error: errors.join(' ') }, { status: 400 });
    if (!Object.keys(updates).length) return NextResponse.json({ success: false, error: 'Nada para atualizar.' }, { status: 400 });
    const { data, error } = await createAdminClient().from('ticket_products').update(updates).eq('id', id).select('*').single();
    if (error) return NextResponse.json({ success: false, error: dbErrorMessage(error) }, { status: 400 });
    return NextResponse.json({ success: true, data });
  } catch (err) {
    return NextResponse.json({ success: false, error: err instanceof Error ? err.message : 'Erro ao atualizar' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  if (!checkAdminAuth(req)) return NextResponse.json({ success: false, error: 'Não autorizado' }, { status: 401 });
  if (!isSupabaseConfigured()) return NextResponse.json({ success: false, error: 'Supabase não está configurado.' }, { status: 500 });

  const id = req.nextUrl.searchParams.get('id') ?? '';
  if (!isUuid(id)) return NextResponse.json({ success: false, error: 'Ingresso inválido.' }, { status: 400 });
  const { error } = await createAdminClient().from('ticket_products').delete().eq('id', id);
  if (error) return NextResponse.json({ success: false, error: dbErrorMessage(error) }, { status: 400 });
  return NextResponse.json({ success: true });
}
