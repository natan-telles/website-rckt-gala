import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { isSupabaseConfigured } from '@/lib/payments';
import { checkAdminAuth } from '@/lib/admin-auth';
import { accessIncludes } from '@/lib/event';
import type { Order, Ticket } from '@/types/database';

export interface AnalyticsData {
  totals: {
    ordersPaid: number;
    ordersPending: number;
    ordersExpired: number;
    ticketsPaid: number;
    ticketsCourtesy: number;
    ticketsVolunteer: number;
    revenueCents: number;
    ticketGala: number;   // pessoas com acesso à Gala (pagos + cortesias)
    ticketDay: number;    // pessoas com acesso ao Day
    checkinGala: number;
    checkinDay: number;
    conversion: number;   // pedidos pagos / pedidos criados
  };
  byProduct: Array<{ name: string; orders: number; tickets: number; revenueCents: number }>;
  byDay: Array<{ day: string; orders: number; paid: number; revenueCents: number }>;
  bySource: Array<{ source: string; orders: number; paid: number }>;
  ages: Array<{ range: string; count: number }>;
  generatedAt: string;
}

const AGE_RANGES: Array<[string, number, number]> = [
  ['até 13', 0, 13],
  ['14–15', 14, 15],
  ['16–17', 16, 17],
  ['18–21', 18, 21],
  ['22–29', 22, 29],
  ['30+', 30, 200],
];

export async function GET(req: NextRequest) {
  if (!checkAdminAuth(req)) return NextResponse.json({ success: false, error: 'Não autorizado' }, { status: 401 });
  if (!isSupabaseConfigured()) return NextResponse.json({ success: false, error: 'Supabase não está configurado.' }, { status: 500 });

  try {
    const supabase = createAdminClient();
    const [ordersRes, ticketsRes] = await Promise.all([
      supabase.from('orders').select('*, ticket_products(name)').limit(5000),
      supabase.from('tickets').select('*').eq('status', 'issued').limit(10000),
    ]);
    const error = ordersRes.error || ticketsRes.error;
    if (error) return NextResponse.json({ success: false, error: error.message }, { status: 500 });

    const now = Date.now();
    const orders = ((ordersRes.data ?? []) as Array<Order & { ticket_products: { name: string } | null }>).map((o) => ({
      ...o,
      status: o.status === 'pending' && o.reserved_until && Date.parse(o.reserved_until) <= now ? ('expired' as const) : o.status,
    }));
    const paidOrderIds = new Set(orders.filter((o) => o.status === 'paid').map((o) => o.id));
    const tickets = ((ticketsRes.data ?? []) as Ticket[]).filter((t) => paidOrderIds.has(t.order_id));

    const paidOrders = orders.filter((o) => o.status === 'paid' && o.kind === 'paid');
    const createdOrders = orders.filter((o) => o.kind === 'paid');

    const totals: AnalyticsData['totals'] = {
      ordersPaid: paidOrders.length,
      ordersPending: orders.filter((o) => o.status === 'pending').length,
      ordersExpired: orders.filter((o) => o.status === 'expired' || o.status === 'cancelled').length,
      ticketsPaid: tickets.filter((t) => t.kind === 'paid').length,
      ticketsCourtesy: tickets.filter((t) => t.kind === 'courtesy').length,
      ticketsVolunteer: tickets.filter((t) => t.kind === 'volunteer').length,
      revenueCents: paidOrders.reduce((sum, o) => sum + (o.paid_amount_cents ?? o.amount_cents), 0),
      ticketGala: tickets.filter((t) => accessIncludes(t.access, 'gala')).length,
      ticketDay: tickets.filter((t) => accessIncludes(t.access, 'day')).length,
      checkinGala: tickets.filter((t) => t.checkin_gala_at).length,
      checkinDay: tickets.filter((t) => t.checkin_day_at).length,
      conversion: createdOrders.length ? Math.round((paidOrders.length / createdOrders.length) * 100) : 0,
    };

    const productMap = new Map<string, { name: string; orders: number; tickets: number; revenueCents: number }>();
    for (const o of paidOrders) {
      const name = o.ticket_products?.name ?? 'Outro';
      const entry = productMap.get(name) ?? { name, orders: 0, tickets: 0, revenueCents: 0 };
      entry.orders += 1;
      entry.tickets += o.quantity;
      entry.revenueCents += o.paid_amount_cents ?? o.amount_cents;
      productMap.set(name, entry);
    }

    const dayMap = new Map<string, { day: string; orders: number; paid: number; revenueCents: number }>();
    for (const o of createdOrders) {
      const day = new Date(o.created_at).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' });
      const entry = dayMap.get(day) ?? { day, orders: 0, paid: 0, revenueCents: 0 };
      entry.orders += 1;
      if (o.status === 'paid') {
        entry.paid += 1;
        entry.revenueCents += o.paid_amount_cents ?? o.amount_cents;
      }
      dayMap.set(day, entry);
    }

    const sourceMap = new Map<string, { source: string; orders: number; paid: number }>();
    for (const o of createdOrders) {
      const source = o.source || 'direct';
      const entry = sourceMap.get(source) ?? { source, orders: 0, paid: 0 };
      entry.orders += 1;
      if (o.status === 'paid') entry.paid += 1;
      sourceMap.set(source, entry);
    }

    const ages = AGE_RANGES.map(([range, min, max]) => ({
      range,
      count: paidOrders.filter((o) => o.age !== null && o.age >= min && o.age <= max).length,
    }));

    const data: AnalyticsData = {
      totals,
      byProduct: Array.from(productMap.values()).sort((a, b) => b.revenueCents - a.revenueCents),
      byDay: Array.from(dayMap.values()),
      bySource: Array.from(sourceMap.values()).sort((a, b) => b.orders - a.orders),
      ages,
      generatedAt: new Date().toISOString(),
    };

    return NextResponse.json({ success: true, data });
  } catch (err) {
    return NextResponse.json({ success: false, error: err instanceof Error ? err.message : 'Erro nas métricas' }, { status: 500 });
  }
}
