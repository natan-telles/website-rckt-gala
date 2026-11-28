import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { isSupabaseConfigured } from '@/lib/payments';
import { checkAdminAuth } from '@/lib/admin-auth';
import { isUuid } from '@/lib/payments/service';
import { renderTicketsPdf, ticketsPdfFilename } from '@/lib/tickets/pdf';
import type { Order, Ticket } from '@/types/database';

// Download do PDF dos ingressos. Só o admin.
// GET /api/admin/tickets/pdf?order=<uuid>   (todos os ingressos do pedido)
// GET /api/admin/tickets/pdf?code=RG-XXXXXXXX (um ingresso)
export async function GET(req: NextRequest) {
  if (!checkAdminAuth(req)) return NextResponse.json({ success: false, error: 'Não autorizado' }, { status: 401 });
  if (!isSupabaseConfigured()) return NextResponse.json({ success: false, error: 'Supabase não está configurado.' }, { status: 500 });

  const { searchParams } = new URL(req.url);
  const code = searchParams.get('code')?.trim().toUpperCase();
  const orderId = searchParams.get('order')?.trim();

  if (!code && !(orderId && isUuid(orderId))) {
    return NextResponse.json({ success: false, error: 'Informe ?code= ou ?order=.' }, { status: 400 });
  }

  const supabase = createAdminClient();
  let ticketsQuery = supabase.from('tickets').select('*').eq('status', 'issued').order('created_at', { ascending: true });
  ticketsQuery = code ? ticketsQuery.eq('ticket_code', code) : ticketsQuery.eq('order_id', orderId!);
  const { data: tickets, error } = await ticketsQuery.returns<Ticket[]>();

  if (error) return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  if (!tickets?.length) return NextResponse.json({ success: false, error: 'Ingresso não encontrado.' }, { status: 404 });

  const { data: order } = await supabase.from('orders').select('id, status, buyer_name, buyer_email').eq('id', tickets[0].order_id).maybeSingle<Pick<Order, 'id' | 'status' | 'buyer_name' | 'buyer_email'>>();
  if (!order || order.status !== 'paid') {
    return NextResponse.json({ success: false, error: 'Este pedido não tem ingressos válidos (não está pago).' }, { status: 409 });
  }

  try {
    const pdf = await renderTicketsPdf({
      buyerName: order.buyer_name,
      buyerEmail: order.buyer_email,
      tickets: tickets.map((t) => ({ attendee_name: t.attendee_name, ticket_code: t.ticket_code, access: t.access, kind: t.kind, note: t.note })),
    });

    return new NextResponse(new Uint8Array(pdf), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${ticketsPdfFilename(code ?? order.id)}"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    console.error('[PDF] Falha ao gerar ingressos:', err);
    return NextResponse.json({ success: false, error: 'Não foi possível gerar o PDF.' }, { status: 500 });
  }
}
