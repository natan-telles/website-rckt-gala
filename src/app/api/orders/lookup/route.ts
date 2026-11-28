import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { isSupabaseConfigured } from '@/lib/payments';
import type { OrderStatus, PublicTicket, TicketAccess } from '@/types/database';

export interface LookupOrder {
  orderId: string;
  createdAt: string;
  status: OrderStatus;
  productName: string;
  access: TicketAccess;
  quantity: number;
  amountCents: number;
  canResume: boolean;
  tickets: PublicTicket[];
}

// "Meus ingressos": busca os pedidos pelo e-mail ou WhatsApp do comprador.
// Devolve só o necessário para a pessoa reabrir o Pix ou ver os códigos.
export async function GET(req: NextRequest) {
  const raw = (req.nextUrl.searchParams.get('q') ?? '').trim();
  if (!raw) {
    return NextResponse.json({ success: false, error: 'Informe o e-mail ou WhatsApp usado na compra.' }, { status: 400 });
  }

  if (!isSupabaseConfigured()) {
    return NextResponse.json({ success: false, error: 'Supabase não está configurado.' }, { status: 500 });
  }

  // E-mail com números (ex.: joao12@...) não pode virar só dígitos
  const isEmail = raw.includes('@');
  const query = isEmail ? raw.toLowerCase() : raw.replace(/\D/g, '');
  if (!isEmail && query.length < 10) {
    return NextResponse.json({ success: false, error: 'Informe o WhatsApp com DDD ou o e-mail completo.' }, { status: 400 });
  }

  try {
    const supabase = createAdminClient();
    const { data: orders, error } = await supabase
      .from('orders')
      .select('id, created_at, status, access, quantity, amount_cents, reserved_until, kind, ticket_products(name)')
      .eq(isEmail ? 'buyer_email' : 'buyer_phone', query)
      .in('status', ['pending', 'paid'])
      .order('created_at', { ascending: false })
      .limit(10);

    if (error) return NextResponse.json({ success: false, error: error.message }, { status: 500 });
    if (!orders?.length) {
      return NextResponse.json({ success: false, error: 'Nenhuma compra encontrada com esse contato.' }, { status: 404 });
    }

    const paidIds = orders.filter((o) => o.status === 'paid').map((o) => o.id);
    const { data: tickets } = paidIds.length
      ? await supabase
          .from('tickets')
          .select('order_id, attendee_name, ticket_code, access')
          .in('order_id', paidIds)
          .eq('status', 'issued')
          .order('created_at', { ascending: true })
      : { data: [] as Array<PublicTicket & { order_id: string }>[] };

    const now = Date.now();
    const data: LookupOrder[] = orders
      .map((o) => {
        const product = o.ticket_products as unknown as { name: string } | null;
        const expired = o.status === 'pending' && o.reserved_until && Date.parse(o.reserved_until) <= now;
        return {
          orderId: o.id,
          createdAt: o.created_at,
          status: (expired ? 'expired' : o.status) as OrderStatus,
          productName: product?.name ?? (o.kind === 'volunteer' ? 'Voluntário' : o.kind === 'courtesy' ? 'Cortesia' : 'Ingresso'),
          access: o.access,
          quantity: o.quantity,
          amountCents: o.amount_cents,
          canResume: o.status === 'pending' && !expired,
          tickets: ((tickets ?? []) as Array<PublicTicket & { order_id: string }>)
            .filter((t) => t.order_id === o.id)
            .map(({ attendee_name, ticket_code, access }) => ({ attendee_name, ticket_code, access })),
        };
      })
      .filter((o) => o.status !== 'expired');

    if (!data.length) {
      return NextResponse.json({ success: false, error: 'Encontramos só pedidos expirados. Faça uma nova compra.' }, { status: 404 });
    }

    return NextResponse.json({ success: true, data });
  } catch (err) {
    console.error('Lookup Error:', err);
    return NextResponse.json({ success: false, error: 'Erro ao consultar. Tente novamente.' }, { status: 500 });
  }
}
