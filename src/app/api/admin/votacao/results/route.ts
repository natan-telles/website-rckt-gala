import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { isSupabaseConfigured } from '@/lib/payments';
import { checkAdminAuth } from '@/lib/admin-auth';
import type { AwardResults } from '@/types/database';

// Apuração agregada no banco (award_results). Só o admin: o resultado é secreto até a Gala.
export async function GET(req: NextRequest) {
  if (!checkAdminAuth(req)) return NextResponse.json({ success: false, error: 'Não autorizado' }, { status: 401 });
  if (!isSupabaseConfigured()) return NextResponse.json({ success: false, error: 'Supabase não está configurado.' }, { status: 500 });

  try {
    const { data, error } = await createAdminClient().rpc('award_results');
    if (error) {
      const hint = /award_results/.test(error.message) ? ' Rode a migração supabase/migrations/2026-12-02-votacao.rckt_gala.sql.' : '';
      return NextResponse.json({ success: false, error: error.message + hint }, { status: 500 });
    }
    return NextResponse.json({ success: true, data: data as AwardResults });
  } catch (err) {
    return NextResponse.json({ success: false, error: err instanceof Error ? err.message : 'Erro na apuração' }, { status: 500 });
  }
}
