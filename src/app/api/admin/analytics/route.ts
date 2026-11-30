import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { isSupabaseConfigured } from '@/lib/payments';
import { checkAdminAuth } from '@/lib/admin-auth';

export interface AnalyticsData {
  totals: {
    ordersPaid: number;
    ordersPending: number;
    ordersExpired: number;
    ordersRefunded: number;
    ticketsPaid: number;
    ticketsCourtesy: number;
    ticketsVolunteer: number;
    revenueCents: number;
    ticketGala: number;   // pessoas com acesso à Gala (pagos + cortesias)
    ticketDay: number;    // pessoas com acesso ao Day
    checkinGala: number;
    checkinDay: number;
    conversion: number;   // pedidos pagos / pedidos criados (%)
  };
  byProduct: Array<{ name: string; orders: number; tickets: number; revenueCents: number }>;
  byDay: Array<{ day: string; orders: number; paid: number; revenueCents: number }>;
  bySource: Array<{ source: string; orders: number; paid: number }>;
  ages: Array<{ range: string; count: number }>;
  generatedAt: string;
}

// Métricas agregadas no banco (analytics_summary) em vez de carregar todos os pedidos
export async function GET(req: NextRequest) {
  if (!checkAdminAuth(req)) return NextResponse.json({ success: false, error: 'Não autorizado' }, { status: 401 });
  if (!isSupabaseConfigured()) return NextResponse.json({ success: false, error: 'Supabase não está configurado.' }, { status: 500 });

  try {
    const { data, error } = await createAdminClient().rpc('analytics_summary');
    if (error) {
      const hint = /analytics_summary/.test(error.message) ? ' Rode a migração supabase/migrations/2026-11-30-revisao.rckt_gala.sql.' : '';
      return NextResponse.json({ success: false, error: error.message + hint }, { status: 500 });
    }
    return NextResponse.json({ success: true, data: data as AnalyticsData });
  } catch (err) {
    return NextResponse.json({ success: false, error: err instanceof Error ? err.message : 'Erro nas métricas' }, { status: 500 });
  }
}
