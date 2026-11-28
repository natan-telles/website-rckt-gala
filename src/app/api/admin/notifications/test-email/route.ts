import { NextRequest, NextResponse } from 'next/server';
import { checkAdminAuth } from '@/lib/admin-auth';
import { sendTestTicketEmail } from '@/lib/notifications/email';

// Dispara o e-mail de ingresso com dados fictícios para testar o Resend e o template
export async function POST(req: NextRequest) {
  if (!checkAdminAuth(req)) return NextResponse.json({ success: false, error: 'Não autorizado' }, { status: 401 });

  const apiKey = process.env.RESEND_API_KEY;
  const emailFrom = process.env.EMAIL_FROM || 'Rocket Gala <onboarding@resend.dev>';

  try {
    const { to } = (await req.json()) as { to?: string };
    if (!to || !to.includes('@')) {
      return NextResponse.json({ success: false, error: 'Informe um endereço de e-mail válido para o teste.' }, { status: 400 });
    }

    const result = await sendTestTicketEmail(to);
    if (!result.success) {
      return NextResponse.json({ success: false, error: result.error || 'Falha ao disparar e-mail via Resend.', config: { emailFrom, hasApiKey: Boolean(apiKey) } });
    }

    return NextResponse.json({
      success: true,
      message: result.simulated ? `Sem RESEND_API_KEY: e-mail simulado no console do servidor (${to}).` : `E-mail de teste enviado para ${to}!`,
      resendId: result.id,
      simulated: result.simulated,
      config: { emailFrom, hasApiKey: Boolean(apiKey) },
    });
  } catch (err) {
    return NextResponse.json({ success: false, error: err instanceof Error ? err.message : 'Erro inesperado no envio de teste.' });
  }
}
