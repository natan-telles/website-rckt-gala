import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { isSupabaseConfigured } from '@/lib/payments';
import { checkAdminAuth } from '@/lib/admin-auth';
import type { AnalyticsTraffic } from '@/types/database';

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
  /** Acessos ao site (analytics_traffic); null quando a migração ainda não rodou */
  traffic: AnalyticsTraffic | null;
  trafficError?: string;
}

type SummaryData = Omit<AnalyticsData, 'traffic' | 'trafficError'>;

// Métricas agregadas no banco (analytics_summary + analytics_traffic) em vez de carregar todos os pedidos.
// As duas rodam em paralelo; falha só nos acessos degrada só aquela seção do painel.
export async function GET(req: NextRequest) {
  if (!checkAdminAuth(req)) return NextResponse.json({ success: false, error: 'Não autorizado' }, { status: 401 });
  if (!isSupabaseConfigured()) return NextResponse.json({ success: false, error: 'Supabase não está configurado.' }, { status: 500 });

  try {
    const supabase = createAdminClient();
    const [summary, traffic] = await Promise.all([supabase.rpc('analytics_summary'), supabase.rpc('analytics_traffic')]);

    if (summary.error) {
      const hint = /analytics_summary/.test(summary.error.message) ? ' Rode a migração supabase/migrations/2026-11-30-revisao.rckt_gala.sql.' : '';
      return NextResponse.json({ success: false, error: summary.error.message + hint }, { status: 500 });
    }

    const data: AnalyticsData = { ...(summary.data as SummaryData), traffic: null };
    if (traffic.error) {
      const hint = /analytics_traffic/.test(traffic.error.message) ? ' Rode a migração supabase/migrations/2026-12-05-acessos.rckt_gala.sql.' : '';
      data.trafficError = traffic.error.message + hint;
    } else {
      data.traffic = traffic.data as AnalyticsTraffic;
    }

    return NextResponse.json({ success: true, data });
  } catch (err) {
    return NextResponse.json({ success: false, error: err instanceof Error ? err.message : 'Erro nas métricas' }, { status: 500 });
  }
}
