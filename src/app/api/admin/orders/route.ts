import { NextRequest, NextResponse, after } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { isSupabaseConfigured } from '@/lib/payments';
import { checkAdminAuth } from '@/lib/admin-auth';
import { isUuid, notifyTicketsIssued, settleOrder } from '@/lib/payments/service';
import { logNotification } from '@/lib/notifications/log';
import type { Order, Ticket } from '@/types/database';

export interface AdminOrder extends Order {
  product_name: string | null;
  tickets: Ticket[];
}

// Lista todos os pedidos com seus ingressos (mais recentes primeiro)
export async function GET(req: NextRequest) {
  if (!checkAdminAuth(req)) {
    return NextResponse.json({ success: false, error: 'Não autorizado' }, { status: 401 });
  }
  if (!isSupabaseConfigured()) {
    return NextResponse.json({ success: false, error: 'Supabase não está configurado. Preencha o .env.local.' }, { status: 500 });
  }

  const supabase = createAdminClient();
  const [ordersRes, ticketsRes] = await Promise.all([
    supabase.from('orders').select('*, ticket_products(name)').order('created_at', { ascending: false }).limit(2000),
    supabase.from('tickets').select('*').order('created_at', { ascending: true }).limit(5000),
  ]);

  const error = ordersRes.error || ticketsRes.error;
  if (error) {
    const hint = /relation .* does not exist/.test(error.message) ? ' Rode o supabase/schema.sql no SQL Editor do Supabase.' : '';
    return NextResponse.json({ success: false, error: error.message + hint }, { status: 500 });
  }

  const ticketsByOrder = new Map<string, Ticket[]>();
  for (const t of (ticketsRes.data ?? []) as Ticket[]) {
    const list = ticketsByOrder.get(t.order_id) ?? [];
    list.push(t);
    ticketsByOrder.set(t.order_id, list);
  }

  const now = Date.now();
  const data: AdminOrder[] = (ordersRes.data ?? []).map((row) => {
    const { ticket_products, ...order } = row as Order & { ticket_products: { name: string } | null };
    // Reserva vencida ainda marcada como pending: mostra como expirada
    const status = order.status === 'pending' && order.reserved_until && Date.parse(order.reserved_until) <= now ? 'expired' : order.status;
    return { ...order, status, product_name: ticket_products?.name ?? null, tickets: ticketsByOrder.get(order.id) ?? [] };
  });

  return NextResponse.json({ success: true, data });
}

type Action = 'approve' | 'cancel' | 'delete' | 'note' | 'cancel_ticket' | 'restore_ticket' | 'rename_ticket';

// Ações do painel sobre um pedido/ingresso
export async function POST(req: NextRequest) {
  if (!checkAdminAuth(req)) {
    return NextResponse.json({ success: false, error: 'Não autorizado' }, { status: 401 });
  }
  if (!isSupabaseConfigured()) {
    return NextResponse.json({ success: false, error: 'Supabase não está configurado.' }, { status: 500 });
  }

  try {
    const body = (await req.json()) as { action?: Action; orderId?: string; ticketId?: string; notes?: string; name?: string };
    const { action, orderId, ticketId } = body;
    const supabase = createAdminClient();

    if (action === 'cancel_ticket' || action === 'restore_ticket' || action === 'rename_ticket') {
      if (!ticketId || !isUuid(ticketId)) return NextResponse.json({ success: false, error: 'Ingresso inválido.' }, { status: 400 });
      const update =
        action === 'rename_ticket'
          ? { attendee_name: (body.name ?? '').trim() }
          : { status: action === 'cancel_ticket' ? 'cancelled' : 'issued' };
      if (action === 'rename_ticket' && (update as { attendee_name: string }).attendee_name.length < 3) {
        return NextResponse.json({ success: false, error: 'Informe o nome completo.' }, { status: 400 });
      }
      const { error } = await supabase.from('tickets').update(update).eq('id', ticketId);
      if (error) return NextResponse.json({ success: false, error: error.message }, { status: 500 });
      return NextResponse.json({ success: true });
    }

    if (!orderId || !isUuid(orderId)) {
      return NextResponse.json({ success: false, error: 'Pedido inválido.' }, { status: 400 });
    }

    const { data: order, error: orderError } = await supabase.from('orders').select('id, status, amount_cents, buyer_name, buyer_email, kind').eq('id', orderId).maybeSingle();
    if (orderError) return NextResponse.json({ success: false, error: orderError.message }, { status: 500 });
    if (!order) return NextResponse.json({ success: false, error: 'Pedido não encontrado.' }, { status: 404 });

    switch (action) {
      case 'approve': {
        // Pagamento recebido por fora (Pix manual, dinheiro): emite os ingressos sem gateway
        if (order.status === 'paid') return NextResponse.json({ success: false, error: 'Este pedido já está pago.' }, { status: 409 });
        const result = await settleOrder({
          orderId,
          transactionId: `MANUAL-${Date.now()}`,
          paidAmountCents: order.amount_cents,
          captureMethod: 'manual',
        });
        await logNotification({
          level: 'info',
          kind: 'order',
          message: `Pedido de ${order.buyer_name} aprovado MANUALMENTE pelo painel (${result.tickets?.map((t) => t.ticket_code).join(', ') ?? 'sem ingressos'}).`,
          orderId,
          email: order.buyer_email,
          meta: { codes: result.tickets?.map((t) => t.ticket_code) },
        });
        after(() => notifyTicketsIssued(result));
        return NextResponse.json({ success: true, status: result.status, tickets: result.tickets ?? [] });
      }
      case 'cancel': {
        const { error } = await supabase.from('orders').update({ status: 'cancelled' }).eq('id', orderId);
        if (error) return NextResponse.json({ success: false, error: error.message }, { status: 500 });
        // Ingressos do pedido deixam de valer na portaria
        await supabase.from('tickets').update({ status: 'cancelled' }).eq('order_id', orderId);
        await logNotification({ level: 'warn', kind: 'order', message: `Pedido de ${order.buyer_name} cancelado pelo painel.`, orderId, email: order.buyer_email });
        return NextResponse.json({ success: true });
      }
      case 'delete': {
        if (order.status === 'paid') return NextResponse.json({ success: false, error: 'Pedido pago não pode ser excluído: cancele-o.' }, { status: 409 });
        const { error } = await supabase.from('orders').delete().eq('id', orderId);
        if (error) return NextResponse.json({ success: false, error: error.message }, { status: 500 });
        return NextResponse.json({ success: true });
      }
      case 'note': {
        const { error } = await supabase.from('orders').update({ notes: (body.notes ?? '').trim() || null }).eq('id', orderId);
        if (error) return NextResponse.json({ success: false, error: error.message }, { status: 500 });
        return NextResponse.json({ success: true });
      }
      default:
        return NextResponse.json({ success: false, error: 'Ação inválida.' }, { status: 400 });
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Erro ao processar';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
