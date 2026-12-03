import { NextRequest, NextResponse, after } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { getPaymentProvider, isSupabaseConfigured } from '@/lib/payments';
import { checkAdminAuth } from '@/lib/admin-auth';
import { confirmOrderPayment, isUuid, notifyTicketsIssued, settleOrder, type ConfirmStatus } from '@/lib/payments/service';
import { logNotification } from '@/lib/notifications/log';
import type { Order, OrderStatus, Ticket } from '@/types/database';

export interface AdminOrder extends Order {
  product_name: string | null;
  tickets: Ticket[];
}

export interface AdminStats {
  paidOrders: number;
  pending: number;
  revenue: number;
  tickets: number;
  gala: number;
  day: number;
  courtesy: number;
  total: number;
}

export interface AdminOrdersResponse {
  success: boolean;
  error?: string;
  data?: AdminOrder[];
  stats?: AdminStats;
  /** created_at do último pedido da página: passe em ?before= para a próxima */
  nextBefore?: string | null;
  hasMore?: boolean;
}

const PAGE_SIZE = 100;
const EXPORT_LIMIT = 5000;
const STATUSES: OrderStatus[] = ['pending', 'paid', 'expired', 'cancelled', 'duplicate', 'refunded'];

// Lista pedidos com ingressos, filtrados e paginados no banco (admin_search_orders).
//   ?status=paid|pending|...   ?q=texto   ?before=<created_at do último>   ?export=1 (tudo, para CSV)
export async function GET(req: NextRequest) {
  if (!checkAdminAuth(req)) {
    return NextResponse.json({ success: false, error: 'Não autorizado' }, { status: 401 });
  }
  if (!isSupabaseConfigured()) {
    return NextResponse.json({ success: false, error: 'Supabase não está configurado. Preencha o .env.local.' }, { status: 500 });
  }

  const params = req.nextUrl.searchParams;
  const statusParam = params.get('status') ?? 'all';
  const status = STATUSES.includes(statusParam as OrderStatus) ? statusParam : 'all';
  const q = (params.get('q') ?? '').trim().slice(0, 100) || null;
  const before = params.get('before');
  const isExport = params.get('export') === '1';
  const limit = isExport ? EXPORT_LIMIT : PAGE_SIZE;

  const supabase = createAdminClient();
  const [ordersRes, statsRes] = await Promise.all([
    supabase.rpc('admin_search_orders', {
      p_status: status,
      p_q: q,
      p_before: before && !Number.isNaN(Date.parse(before)) ? before : null,
      p_limit: limit + 1,
    }),
    before || isExport ? Promise.resolve({ data: null, error: null }) : supabase.rpc('admin_stats'),
  ]);

  const error = ordersRes.error || statsRes.error;
  if (error) {
    const hint = /admin_search_orders|admin_stats/.test(error.message)
      ? ' Rode a migração supabase/migrations/2026-11-30-revisao.rckt_gala.sql no SQL Editor.'
      : /relation .* does not exist/.test(error.message)
        ? ' Rode o supabase/schema.sql no SQL Editor do Supabase.'
        : '';
    return NextResponse.json({ success: false, error: error.message + hint }, { status: 500 });
  }

  const rows = (ordersRes.data ?? []) as AdminOrder[];
  const hasMore = rows.length > limit;
  const data = hasMore ? rows.slice(0, limit) : rows;

  const response: AdminOrdersResponse = {
    success: true,
    data,
    stats: (statsRes.data as AdminStats | null) ?? undefined,
    nextBefore: hasMore ? data[data.length - 1]?.created_at ?? null : null,
    hasMore,
  };
  return NextResponse.json(response);
}

type Action = 'approve' | 'verify' | 'cancel' | 'delete' | 'note' | 'cancel_ticket' | 'restore_ticket' | 'rename_ticket';

// Mensagem exibida no painel para cada resultado da consulta ao gateway
const VERIFY_MESSAGES: Record<ConfirmStatus, string> = {
  confirmed: 'Pagamento encontrado no gateway: pedido confirmado e ingressos emitidos. O e-mail está sendo enviado (confira em Logs se não chegar).',
  already_confirmed: 'Este pedido já estava confirmado.',
  duplicate: 'Pedido pago em duplicidade: estorne o segundo pagamento no gateway.',
  not_paid: 'O gateway ainda não registra pagamento para esta cobrança.',
  reversed: 'O gateway informa estorno ou chargeback: pedido e ingressos revogados.',
  amount_mismatch: 'Valor pago no gateway é menor que o do pedido. Confira antes de aprovar manualmente.',
  not_found: 'O gateway não reconhece esta cobrança (referência inválida ou de outra conta).',
};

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

    const { data: order, error: orderError } = await supabase.from('orders').select('id, status, amount_cents, buyer_name, buyer_email, kind, provider, provider_ref, payment_method').eq('id', orderId).maybeSingle();
    if (orderError) return NextResponse.json({ success: false, error: orderError.message }, { status: 500 });
    if (!order) return NextResponse.json({ success: false, error: 'Pedido não encontrado.' }, { status: 404 });

    switch (action) {
      case 'verify': {
        // Consulta a cobrança no gateway e confirma se estiver paga (recupera webhook perdido).
        // Mesma trilha do webhook: verifyPayment no gateway → confirm_payment no banco → e-mail.
        if (order.kind !== 'paid') return NextResponse.json({ success: false, error: 'Cortesias não passam pelo gateway.' }, { status: 409 });
        if (!order.provider_ref) return NextResponse.json({ success: false, error: 'Este pedido não chegou a gerar cobrança no gateway.' }, { status: 409 });
        if (order.payment_method === 'card') {
          return NextResponse.json({ success: false, error: 'Cartão: a cobrança só pode ser conferida pelo retorno do Checkout Pro ou pelo webhook.' }, { status: 409 });
        }
        let provider;
        try {
          provider = getPaymentProvider(order.provider ?? undefined);
        } catch {
          return NextResponse.json({ success: false, error: `Gateway "${order.provider}" não está mais integrado: aprove manualmente após conferir no painel dele.` }, { status: 409 });
        }
        const result = await confirmOrderPayment(
          { orderId, transactionId: order.provider_ref, providerRef: order.provider_ref, receiptUrl: null, captureMethod: 'pix' },
          provider,
          { throttleMs: 0 }
        );
        if (result.status === 'confirmed') {
          await logNotification({
            level: 'info',
            kind: 'order',
            message: `Pedido de ${order.buyer_name} confirmado pelo painel após consulta ao gateway (${result.tickets?.map((t) => t.ticket_code).join(', ') ?? 'sem ingressos'}).`,
            orderId,
            email: order.buyer_email,
            meta: { providerRef: order.provider_ref, codes: result.tickets?.map((t) => t.ticket_code) },
          });
          after(() => notifyTicketsIssued(result));
        }
        return NextResponse.json({
          success: true,
          ok: result.status === 'confirmed' || result.status === 'already_confirmed',
          status: result.status,
          message: VERIFY_MESSAGES[result.status],
          tickets: result.tickets ?? [],
        });
      }
      case 'approve': {
        // Pagamento recebido por fora (Pix manual, dinheiro): emite os ingressos sem gateway
        if (order.status === 'paid' || order.status === 'duplicate') return NextResponse.json({ success: false, error: 'Este pedido já está pago.' }, { status: 409 });
        if (order.status === 'refunded') return NextResponse.json({ success: false, error: 'Este pedido foi estornado. Crie um pedido novo.' }, { status: 409 });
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
        if (order.status === 'paid' || order.status === 'duplicate') return NextResponse.json({ success: false, error: 'Pedido pago não pode ser excluído: cancele-o.' }, { status: 409 });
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
