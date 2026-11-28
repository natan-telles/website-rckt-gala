import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { isSupabaseConfigured } from '@/lib/payments';
import { checkAdminAuth } from '@/lib/admin-auth';
import { sendTicketEmail } from '@/lib/notifications/email';
import { logNotification } from '@/lib/notifications/log';
import { buildTicketsPdfAttachment } from '@/lib/tickets/pdf';
import { TICKET_KINDS } from '@/lib/tickets/kinds';
import type { TicketAccess } from '@/types/database';

interface IssueResult {
  success: boolean;
  error?: string;
  already_issued?: boolean;
  order_id: string;
  name: string;
  email: string | null;
  phone: string | null;
  ticket_code: string;
  kind: 'courtesy' | 'volunteer';
  access: TicketAccess;
}

/**
 * Emite um ingresso cortesia ou de voluntário (só o admin).
 * Body: { name, phone, email, access, note?, sendEmail?, kind }
 * - Cortesia: nome + WhatsApp obrigatórios (e-mail opcional). Código RG-C-XXXXXX.
 * - Voluntário: só o nome. Código RG-V-XXXXXX. Não entra na receita.
 * - Não ocupa capacidade de produto.
 * - sendEmail (padrão true): envia o e-mail com QR + PDF quando houver e-mail.
 */
export async function POST(req: NextRequest) {
  if (!checkAdminAuth(req)) {
    return NextResponse.json({ success: false, error: 'Não autorizado' }, { status: 401 });
  }
  if (!isSupabaseConfigured()) {
    return NextResponse.json({ success: false, error: 'Supabase não está configurado.' }, { status: 500 });
  }

  try {
    const { name, phone, email, access = 'gala', note, sendEmail = true, kind = 'courtesy' } = (await req.json()) as {
      name?: string;
      phone?: string;
      email?: string;
      access?: TicketAccess;
      note?: string;
      sendEmail?: boolean;
      kind?: 'courtesy' | 'volunteer';
    };

    const ticketKind: 'courtesy' | 'volunteer' = kind === 'volunteer' ? 'volunteer' : 'courtesy';
    const label = ticketKind === 'volunteer' ? 'voluntário' : 'cortesia';
    const cleanName = (name ?? '').trim();
    const cleanPhone = (phone ?? '').replace(/\D/g, '');
    const cleanEmail = (email ?? '').trim().toLowerCase();

    if (!cleanName) return NextResponse.json({ success: false, error: 'Informe o nome.' }, { status: 400 });
    if (ticketKind === 'courtesy' && cleanPhone.length < 10) {
      return NextResponse.json({ success: false, error: 'Nome e WhatsApp (com DDD) são obrigatórios para a cortesia.' }, { status: 400 });
    }
    if (cleanPhone && cleanPhone.length < 10) {
      return NextResponse.json({ success: false, error: 'WhatsApp inválido (use DDD). Deixe em branco para emitir sem telefone.' }, { status: 400 });
    }
    if (cleanEmail && !cleanEmail.includes('@')) {
      return NextResponse.json({ success: false, error: 'E-mail inválido. Deixe em branco para emitir sem e-mail.' }, { status: 400 });
    }

    const supabase = createAdminClient();
    const { data, error } = await supabase.rpc('issue_courtesy_ticket', {
      p_name: cleanName,
      p_phone: cleanPhone || null,
      p_email: cleanEmail || null,
      p_access: ['gala', 'day', 'both'].includes(access) ? access : 'gala',
      p_note: note?.trim() || null,
      p_kind: ticketKind,
    });

    if (error) {
      const hint = /issue_courtesy_ticket/.test(error.message) ? ' Rode o supabase/schema.sql no SQL Editor do Supabase.' : '';
      return NextResponse.json({ success: false, error: error.message + hint }, { status: 500 });
    }

    const result = data as IssueResult | null;
    if (!result?.success) {
      return NextResponse.json({ success: false, error: `Não foi possível emitir o ingresso de ${label} (campos obrigatórios).` }, { status: 400 });
    }

    let emailSent = false;
    let emailError: string | undefined;
    const canEmail = Boolean(result.email);
    const ticket = { attendee_name: result.name, ticket_code: result.ticket_code, access: result.access };

    if (sendEmail && canEmail && !result.already_issued) {
      const pdf = await buildTicketsPdfAttachment(
        { buyerName: result.name, buyerEmail: result.email, tickets: [{ ...ticket, kind: ticketKind, note: note?.trim() || null }] },
        result.order_id
      );
      const emailRes = await sendTicketEmail({
        to: result.email as string,
        name: result.name,
        orderId: result.order_id,
        tickets: [ticket],
        kind: ticketKind,
        pdf,
      });
      emailSent = emailRes.success;
      emailError = emailRes.error;
    }

    await logNotification({
      level: 'info',
      kind: 'ticket',
      message:
        `${TICKET_KINDS[ticketKind].label} ${result.already_issued ? 'já existia' : 'emitido'}: ${result.ticket_code} para ${result.name} (${result.email ?? result.phone ?? 'sem contato'})` +
        (note?.trim() ? ` · ${note.trim()}` : '') +
        (!canEmail ? ' · sem e-mail (entrega por PDF/WhatsApp)' : sendEmail ? (emailSent ? ' · e-mail enviado' : result.already_issued ? '' : ' · e-mail FALHOU') : ' · e-mail não enviado') + '.',
      orderId: result.order_id,
      email: result.email,
      meta: { ticketCode: result.ticket_code, kind: ticketKind, access: result.access, alreadyIssued: result.already_issued, sendEmail, emailSent },
    });

    return NextResponse.json({
      success: true,
      alreadyIssued: Boolean(result.already_issued),
      emailSent,
      emailError,
      hasEmail: canEmail,
      ticket: result,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Erro ao emitir ingresso';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
