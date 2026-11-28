import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { checkCheckinAuth } from '@/lib/admin-auth';
import { accessIncludes } from '@/lib/event';
import type { EventKey, Ticket } from '@/types/database';

function parseEvent(value: string | null | undefined): EventKey {
  return value === 'day' ? 'day' : 'gala';
}

// Contador ao vivo da portaria do evento (?event=gala|day)
export async function GET(req: NextRequest) {
  if (!checkCheckinAuth(req)) {
    return NextResponse.json({ success: false, error: 'Não autorizado' }, { status: 401 });
  }

  const event = parseEvent(req.nextUrl.searchParams.get('event'));
  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from('tickets')
    .select('kind, access, status, checkin_gala_at, checkin_day_at, orders!inner(status)')
    .eq('status', 'issued')
    .eq('orders.status', 'paid');

  if (error) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }

  const rows = ((data ?? []) as unknown as Pick<Ticket, 'kind' | 'access' | 'status' | 'checkin_gala_at' | 'checkin_day_at'>[]).filter((t) => accessIncludes(t.access, event));
  const inAt = (t: (typeof rows)[number]) => (event === 'gala' ? t.checkin_gala_at : t.checkin_day_at);
  const total = rows.length;
  const checkedIn = rows.filter((t) => inAt(t)).length;
  const courtesyTotal = rows.filter((t) => t.kind === 'courtesy').length;
  const courtesyIn = rows.filter((t) => t.kind === 'courtesy' && inAt(t)).length;
  const volunteerTotal = rows.filter((t) => t.kind === 'volunteer').length;
  const volunteerIn = rows.filter((t) => t.kind === 'volunteer' && inAt(t)).length;
  const since = Date.now() - 15 * 60 * 1000;
  const last15min = rows.filter((t) => {
    const at = inAt(t);
    return at && new Date(at).getTime() >= since;
  }).length;

  return NextResponse.json({
    success: true,
    stats: { event, total, checkedIn, remaining: total - checkedIn, courtesyTotal, courtesyIn, volunteerTotal, volunteerIn, last15min, at: new Date().toISOString() },
  });
}

export type CheckinResult = {
  success: boolean;
  status: string;
  error?: string;
  name?: string;
  buyer_name?: string;
  ticket_code?: string;
  kind?: 'paid' | 'courtesy' | 'volunteer';
  access?: 'gala' | 'day' | 'both';
  checkin_at?: string;
};

// Valida um ingresso na portaria do evento informado
export async function POST(req: NextRequest) {
  if (!checkCheckinAuth(req)) {
    return NextResponse.json({ success: false, error: 'Não autorizado' }, { status: 401 });
  }

  try {
    const { ticketCode, event } = (await req.json()) as { ticketCode?: string; event?: string };
    if (typeof ticketCode !== 'string' || !ticketCode.trim()) {
      return NextResponse.json({ success: false, error: 'Informe o código do ingresso.' }, { status: 400 });
    }

    const { data, error } = await createAdminClient().rpc('check_in_ticket', {
      p_ticket_code: ticketCode,
      p_event: parseEvent(event),
    });

    if (error) {
      console.error('[CHECK-IN] Falha ao validar ingresso:', error.message);
      return NextResponse.json({ success: false, error: 'Não foi possível validar o ingresso.' }, { status: 500 });
    }

    const result = data as CheckinResult;
    return NextResponse.json(result, { status: result.success ? 200 : 409 });
  } catch (error) {
    console.error('[CHECK-IN] Erro inesperado:', error);
    return NextResponse.json({ success: false, error: 'Dados de check-in inválidos.' }, { status: 400 });
  }
}
