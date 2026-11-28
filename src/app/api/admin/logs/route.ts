import { NextRequest, NextResponse } from 'next/server';
import { isSupabaseConfigured } from '@/lib/payments';
import { checkAdminAuth } from '@/lib/admin-auth';
import { listNotificationLogs, LogLevel } from '@/lib/notifications/log';

// Lista os registros de notification_logs (mais recentes primeiro)
export async function GET(req: NextRequest) {
  if (!checkAdminAuth(req)) return NextResponse.json({ success: false, error: 'Não autorizado' }, { status: 401 });
  if (!isSupabaseConfigured()) return NextResponse.json({ success: false, error: 'Supabase não está configurado.' }, { status: 500 });

  const { searchParams } = new URL(req.url);
  const levelParam = searchParams.get('level') ?? 'all';
  const level: LogLevel | 'all' = ['info', 'warn', 'error'].includes(levelParam) ? (levelParam as LogLevel) : 'all';
  const limit = Number(searchParams.get('limit') ?? 200);

  try {
    const logs = await listNotificationLogs({ level, limit });
    return NextResponse.json({ success: true, logs });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Erro ao carregar logs';
    const hint = /notification_logs/.test(message) ? ' Rode o supabase/schema.sql no SQL Editor do Supabase.' : '';
    return NextResponse.json({ success: false, error: message + hint }, { status: 500 });
  }
}
