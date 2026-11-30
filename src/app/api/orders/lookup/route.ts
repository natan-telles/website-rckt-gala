import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { isSupabaseConfigured } from '@/lib/payments';
import { sendTicketEmail } from '@/lib/notifications/email';
import { logNotification } from '@/lib/notifications/log';
import { buildTicketsPdfAttachment } from '@/lib/tickets/pdf';
import { clientIp, rateLimit, tooManyRequests } from '@/lib/rate-limit';
import type { OrderStatus, Ticket, TicketAccess } from '@/types/database';

export interface LookupOrder {
  /** Só vem para pedido pendente (retomar o Pix). Pedido pago não expõe o link. */
  orderId: string | null;
  createdAt: string;
  status: OrderStatus;
  productName: string;
  access: TicketAccess;
  quantity: number;
  amountCents: number;
  canResume: boolean;
  /** Quantos ingressos válidos o pedido tem (os códigos só vão por e-mail) */
  ticketCount: number;
  /** E-mail do cadastro, mascarado: jo***@gmail.com */
  maskedEmail: string | null;
}

const LOOKUP_ATTEMPTS = 20;
const RESEND_ATTEMPTS = 3;
const WINDOW_MS = 15 * 60 * 1000;
const RESEND_PER_ORDER_MS = 10 * 60 * 1000;

function parseQuery(raw: string) {
  // E-mail com números (ex.: joao12@...) não pode virar só dígitos
  const isEmail = raw.includes('@');
  const query = isEmail ? raw.toLowerCase() : raw.replace(/\D/g, '');
  if (!isEmail && query.length < 10) return null;
  return { isEmail, query };
}

function maskEmail(email: string | null) {
  if (!email || !email.includes('@')) return null;
  const [user, domain] = email.split('@');
  const visible = user.slice(0, 2);
  return `${visible}${'*'.repeat(Math.max(3, user.length - 2))}@${domain}`;
}

async function findOrders(isEmail: boolean, query: string) {
  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from('orders')
    .select('id, created_at, status, access, quantity, amount_cents, reserved_until, kind, buyer_name, buyer_email, receipt_url, ticket_products(name)')
    .eq(isEmail ? 'buyer_email' : 'buyer_phone', query)
    .in('status', ['pending', 'paid'])
    .order('created_at', { ascending: false })
    .limit(10);
  if (error) throw new Error(error.message);

  const now = Date.now();
  return (data ?? [])
    .map((o) => {
      const expired = o.status === 'pending' && o.reserved_until && Date.parse(o.reserved_until) <= now;
      return { ...o, status: (expired ? 'expired' : o.status) as OrderStatus };
    })
    .filter((o) => o.status !== 'expired');
}

// "Meus ingressos": busca os pedidos pelo e-mail ou WhatsApp do comprador.
// Nunca devolve os códigos dos ingressos: quem souber só o telefone de alguém não pode
// gerar o QR dessa pessoa. Os códigos vão para o e-mail cadastrado (POST abaixo).
export async function GET(req: NextRequest) {
  const raw = (req.nextUrl.searchParams.get('q') ?? '').trim();
  if (!raw) {
    return NextResponse.json({ success: false, error: 'Informe o e-mail ou WhatsApp usado na compra.' }, { status: 400 });
  }

  if (!isSupabaseConfigured()) {
    return NextResponse.json({ success: false, error: 'Supabase não está configurado.' }, { status: 500 });
  }

  const limit = rateLimit(`lookup:${clientIp(req)}`, LOOKUP_ATTEMPTS, WINDOW_MS);
  if (!limit.allowed) return tooManyRequests(limit);

  const parsed = parseQuery(raw);
  if (!parsed) {
    return NextResponse.json({ success: false, error: 'Informe o WhatsApp com DDD ou o e-mail completo.' }, { status: 400 });
  }

  try {
    const orders = await findOrders(parsed.isEmail, parsed.query);
    if (!orders.length) {
      return NextResponse.json({ success: false, error: 'Nenhuma compra válida encontrada com esse contato.' }, { status: 404 });
    }

    const supabase = createAdminClient();
    const paidIds = orders.filter((o) => o.status === 'paid').map((o) => o.id);
    const { data: tickets } = paidIds.length
      ? await supabase.from('tickets').select('order_id').in('order_id', paidIds).eq('status', 'issued')
      : { data: [] as Array<{ order_id: string }> };
    const countByOrder = new Map<string, number>();
    for (const t of tickets ?? []) countByOrder.set(t.order_id, (countByOrder.get(t.order_id) ?? 0) + 1);

    const data: LookupOrder[] = orders.map((o) => {
      const product = o.ticket_products as unknown as { name: string } | null;
      const canResume = o.status === 'pending';
      return {
        orderId: canResume ? o.id : null,
        createdAt: o.created_at,
        status: o.status,
        productName: product?.name ?? (o.kind === 'volunteer' ? 'Voluntário' : o.kind === 'courtesy' ? 'Cortesia' : 'Ingresso'),
        access: o.access,
        quantity: o.quantity,
        amountCents: o.amount_cents,
        canResume,
        ticketCount: countByOrder.get(o.id) ?? 0,
        maskedEmail: maskEmail(o.buyer_email),
      };
    });

    return NextResponse.json({ success: true, data });
  } catch (err) {
    console.error('Lookup Error:', err);
    return NextResponse.json({ success: false, error: 'Erro ao consultar. Tente novamente.' }, { status: 500 });
  }
}

// Reenvia os ingressos dos pedidos pagos desse contato para o e-mail DO CADASTRO.
// Quem pede não escolhe o destino, então não dá para desviar o ingresso de outra pessoa.
export async function POST(req: NextRequest) {
  if (!isSupabaseConfigured()) {
    return NextResponse.json({ success: false, error: 'Supabase não está configurado.' }, { status: 500 });
  }

  const limit = rateLimit(`lookup-resend:${clientIp(req)}`, RESEND_ATTEMPTS, WINDOW_MS);
  if (!limit.allowed) return tooManyRequests(limit, 'Você já pediu o reenvio várias vezes. Confira a caixa de spam e aguarde 15 minutos.');

  try {
    const { q } = (await req.json()) as { q?: string };
    const parsed = parseQuery((q ?? '').trim());
    if (!parsed) {
      return NextResponse.json({ success: false, error: 'Informe o WhatsApp com DDD ou o e-mail completo.' }, { status: 400 });
    }

    const orders = (await findOrders(parsed.isEmail, parsed.query)).filter((o) => o.status === 'paid' && o.buyer_email);
    if (!orders.length) {
      return NextResponse.json({ success: false, error: 'Nenhum pedido pago com e-mail cadastrado para esse contato.' }, { status: 404 });
    }

    const supabase = createAdminClient();
    let sent = 0;
    let skipped = 0;
    for (const order of orders) {
      // Um reenvio por pedido a cada 10 min, independente de quem pediu
      if (!rateLimit(`lookup-resend-order:${order.id}`, 1, RESEND_PER_ORDER_MS).allowed) {
        skipped += 1;
        continue;
      }

      const { data: tickets } = await supabase
        .from('tickets')
        .select('*')
        .eq('order_id', order.id)
        .eq('status', 'issued')
        .order('created_at', { ascending: true })
        .returns<Ticket[]>();
      if (!tickets?.length) continue;

      const publicTickets = tickets.map((t) => ({ attendee_name: t.attendee_name, ticket_code: t.ticket_code, access: t.access }));
      const pdf = await buildTicketsPdfAttachment(
        { buyerName: order.buyer_name, buyerEmail: order.buyer_email, tickets: tickets.map((t) => ({ ...t, kind: t.kind, note: t.note })) },
        order.id
      );
      const result = await sendTicketEmail({
        to: order.buyer_email as string,
        name: order.buyer_name,
        orderId: order.id,
        tickets: publicTickets,
        kind: order.kind,
        receiptUrl: order.receipt_url,
        pdf,
      });
      if (result.success) sent += 1;

      await logNotification({
        level: result.success ? 'info' : 'warn',
        kind: 'ticket',
        message: `Reenvio pedido pelo site ("Meus ingressos") para ${order.buyer_email}: ${result.success ? 'enviado' : 'falhou'}.`,
        orderId: order.id,
        email: order.buyer_email,
        meta: { via: 'lookup', ip: clientIp(req) },
      });
    }

    const maskedEmail = maskEmail(orders[0].buyer_email);
    if (!sent && skipped) {
      return NextResponse.json({ success: true, sent: 0, maskedEmail, message: `Já enviamos há pouco para ${maskedEmail}. Confira a caixa de spam.` });
    }
    if (!sent) {
      return NextResponse.json({ success: false, error: 'Não foi possível enviar agora. Fale com a organização.' }, { status: 502 });
    }
    return NextResponse.json({ success: true, sent, maskedEmail, message: `Ingressos enviados para ${maskedEmail}.` });
  } catch (err) {
    console.error('Lookup Resend Error:', err);
    return NextResponse.json({ success: false, error: 'Erro ao reenviar. Tente novamente.' }, { status: 500 });
  }
}
