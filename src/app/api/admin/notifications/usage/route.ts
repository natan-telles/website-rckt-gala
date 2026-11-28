import { NextRequest, NextResponse } from 'next/server';
import { checkAdminAuth } from '@/lib/admin-auth';
import { getResendUsage, emailsRemaining, describeUsage } from '@/lib/notifications/usage';

// Uso atual da cota do Resend (painel)
export async function GET(req: NextRequest) {
  if (!checkAdminAuth(req)) return NextResponse.json({ success: false, error: 'Não autorizado' }, { status: 401 });

  const usage = await getResendUsage();
  return NextResponse.json({ success: true, usage, remaining: emailsRemaining(usage), summary: describeUsage(usage) });
}
