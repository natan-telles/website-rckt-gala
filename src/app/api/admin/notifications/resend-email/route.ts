import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { isSupabaseConfigured } from '@/lib/payments';
import { checkAdminAuth } from '@/lib/admin-auth';
import { isUuid } from '@/lib/payments/service';
import { sendTicketEmail } from '@/lib/notifications/email';
import { buildTicketsPdfAttachment } from '@/lib/tickets/pdf';
import type { Order, Ticket } from '@/types/database';

// Reenvia o e-mail com os ingressos de um pedido pago (para o e-mail do cadastro ou outro)
export async function POST(req: NextRequest) {
  if (!checkAdminAuth(req)) return NextResponse.json({ success: false, error: 'Não autorizado' }, { status: 401 });
  if (!isSupabaseConfigured()) return NextResponse.json({ success: false, error: 'Supabase não está configurado.' }, { status: 500 });

  try {
    const { orderId, targetEmail } = (await req.json()) as { orderId?: string; targetEmail?: string };
    if (!orderId || !isUuid(orderId)) return NextResponse.json({ success: false, error: 'Pedido inválido.' }, { status: 400 });

    const supabase = createAdminClient();
    const { data: order, error } = await supabase.from('orders').select('*').eq('id', orderId).maybeSingle<Order>();
    if (error) return NextResponse.json({ success: false, error: error.message }, { status: 500 });
    if (!order) return NextResponse.json({ success: false, error: 'Pedido não encontrado.' }, { status: 404 });
    if (order.status !== 'paid') return NextResponse.json({ success: false, error: 'Este pedido ainda não está pago.' }, { status: 409 });

    const to = (targetEmail?.trim() || order.buyer_email || '').toLowerCase();
    if (!to.includes('@')) return NextResponse.json({ success: false, error: 'Informe um e-mail válido.' }, { status: 400 });

    const { data: tickets } = await supabase.from('tickets').select('*').eq('order_id', orderId).eq('status', 'issued').order('created_at', { ascending: true }).returns<Ticket[]>();
    if (!tickets?.length) return NextResponse.json({ success: false, error: 'Este pedido não tem ingressos válidos.' }, { status: 409 });

    const publicTickets = tickets.map((t) => ({ attendee_name: t.attendee_name, ticket_code: t.ticket_code, access: t.access }));
    const pdf = await buildTicketsPdfAttachment(
      { buyerName: order.buyer_name, buyerEmail: to, tickets: tickets.map((t) => ({ ...t, kind: t.kind, note: t.note })) },
      order.id
    );

    const result = await sendTicketEmail({
      to,
      name: order.buyer_name,
      orderId: order.id,
      tickets: publicTickets,
      kind: order.kind,
      receiptUrl: order.receipt_url,
      pdf,
    });

    if (!result.success) {
      return NextResponse.json({ success: false, error: result.error || 'Falha ao enviar e-mail.' });
    }

    return NextResponse.json({
      success: true,
      message: `Ingressos reenviados para ${to} (${order.buyer_name}).`,
      resendId: result.id,
      simulated: result.simulated,
    });
  } catch (err) {
    return NextResponse.json({ success: false, error: err instanceof Error ? err.message : 'Erro inesperado ao reenviar.' }, { status: 500 });
  }
}
