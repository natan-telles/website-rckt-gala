import { createAdminClient } from '@/lib/supabase/admin';
import { getAppUrl } from '@/lib/app-url';
import { sendTicketEmail } from '@/lib/notifications/email';
import { logNotification } from '@/lib/notifications/log';
import { buildTicketsPdfAttachment } from '@/lib/tickets/pdf';
import type { PublicTicket, TicketAccess } from '@/types/database';
import { getPaymentProvider } from '.';
import { PaymentProvider, PaymentReference } from './types';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string) {
  return UUID_REGEX.test(value);
}

export function getWebhookUrl(providerName: string, requestOrigin?: string) {
  const url = new URL(`${getAppUrl(requestOrigin)}/api/webhooks/${providerName}`);
  const token = process.env.PAYMENT_WEBHOOK_TOKEN;
  if (token) url.searchParams.set('token', token);
  return url.toString();
}

export type ConfirmStatus =
  | 'confirmed'          // pagamento verificado agora, ingressos emitidos
  | 'already_confirmed'  // notificação repetida
  | 'duplicate'          // pedido pago duas vezes: estornar manualmente
  | 'not_paid'           // gateway ainda não confirma o pagamento
  | 'amount_mismatch'    // valor pago menor que o do pedido
  | 'not_found';

export interface ConfirmResult {
  status: ConfirmStatus;
  orderId?: string | null;
  tickets?: PublicTicket[];
  issued?: {
    orderId: string;
    name: string;
    email: string | null;
    access: TicketAccess;
    receiptUrl: string | null;
  };
}

export interface ConfirmRpcResult {
  success: boolean;
  newly_paid?: boolean;
  duplicate?: boolean;
  order_id?: string;
  buyer_name?: string;
  buyer_email?: string | null;
  access?: TicketAccess;
  tickets?: PublicTicket[];
  receipt_url?: string | null;
}

// Verifica o pagamento direto no gateway (nunca confia no payload recebido)
// e emite os ingressos de forma atômica e idempotente.
export async function confirmOrderPayment(
  ref: PaymentReference,
  provider: PaymentProvider = getPaymentProvider()
): Promise<ConfirmResult> {
  if (ref.orderId && !isUuid(ref.orderId)) return { status: 'not_found' };

  const supabase = createAdminClient();

  // Atalho para notificações repetidas: evita consultar o gateway de novo
  if (ref.orderId) {
    const already = await getSettledOrder(ref.orderId);
    if (already) return already;
  }

  const verified = await provider.verifyPayment(ref);
  if (!verified.paid) return { status: 'not_paid', orderId: ref.orderId };

  // O pedido vem da resposta do gateway; se a referência também trouxe um, precisam bater
  const orderId = verified.orderId;
  if (!orderId || !isUuid(orderId) || (ref.orderId && ref.orderId !== orderId)) {
    console.error(`[PAGAMENTO] Pagamento ${ref.transactionId} sem pedido correspondente (${orderId}).`);
    return { status: 'not_found' };
  }

  const { data: order, error: orderError } = await supabase
    .from('orders')
    .select('id, amount_cents')
    .eq('id', orderId)
    .maybeSingle();

  if (orderError) throw new Error(orderError.message);
  if (!order) return { status: 'not_found' };

  if (verified.amountCents < order.amount_cents) {
    console.error(`[PAGAMENTO] Valor divergente no pedido ${order.id}: esperado ${order.amount_cents}, recebido ${verified.amountCents}`);
    return { status: 'amount_mismatch', orderId: order.id };
  }

  return settleOrder({
    orderId: order.id,
    transactionId: ref.transactionId,
    paidAmountCents: verified.paidAmountCents || verified.amountCents,
    captureMethod: verified.captureMethod ?? ref.captureMethod,
    receiptUrl: ref.receiptUrl,
    providerRef: ref.providerRef,
  });
}

// Chama confirm_payment no banco. Usada pelo gateway e pela aprovação manual do admin.
export async function settleOrder(input: {
  orderId: string;
  transactionId: string;
  paidAmountCents: number;
  captureMethod?: string | null;
  receiptUrl?: string | null;
  providerRef?: string | null;
}): Promise<ConfirmResult> {
  const supabase = createAdminClient();
  const { data, error } = await supabase.rpc('confirm_payment', {
    p_order_id: input.orderId,
    p_transaction_id: input.transactionId,
    p_paid_amount_cents: input.paidAmountCents,
    p_capture_method: input.captureMethod ?? null,
    p_receipt_url: input.receiptUrl ?? null,
    p_provider_ref: input.providerRef ?? null,
  });

  if (error) throw new Error(error.message);

  const result = data as ConfirmRpcResult | null;
  if (!result?.success) return { status: 'not_found' };

  if (result.duplicate) {
    console.error(`[PAGAMENTO] Pagamento duplicado no pedido ${input.orderId}: estornar manualmente.`);
    return { status: 'duplicate', orderId: input.orderId, tickets: result.tickets ?? [] };
  }

  if (!result.newly_paid) {
    return { status: 'already_confirmed', orderId: input.orderId, tickets: result.tickets ?? [] };
  }

  return {
    status: 'confirmed',
    orderId: input.orderId,
    tickets: result.tickets ?? [],
    issued: {
      orderId: input.orderId,
      name: result.buyer_name ?? '',
      email: result.buyer_email ?? null,
      access: result.access ?? 'gala',
      receiptUrl: result.receipt_url ?? null,
    },
  };
}

async function getSettledOrder(orderId: string): Promise<ConfirmResult | null> {
  const supabase = createAdminClient();

  const { data: order, error } = await supabase
    .from('orders')
    .select('id, status')
    .eq('id', orderId)
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!order) return { status: 'not_found' };
  if (order.status !== 'paid' && order.status !== 'duplicate') return null;

  const { data: tickets } = await supabase
    .from('tickets')
    .select('attendee_name, ticket_code, access')
    .eq('order_id', orderId)
    .order('created_at', { ascending: true })
    .returns<PublicTicket[]>();

  return {
    status: order.status === 'paid' ? 'already_confirmed' : 'duplicate',
    orderId,
    tickets: tickets ?? [],
  };
}

// Envia os ingressos por e-mail apenas na primeira confirmação
export async function notifyTicketsIssued(result: ConfirmResult) {
  if (result.status !== 'confirmed' || !result.issued || !result.tickets?.length) return;
  const { issued, tickets } = result;

  if (!issued.email) {
    await logNotification({
      level: 'warn',
      kind: 'ticket',
      message: `Pedido ${issued.orderId} pago sem e-mail cadastrado: envie os ingressos pelo painel.`,
      orderId: issued.orderId,
    });
    return;
  }

  // PDF vai em anexo (além dos QR inline); se a geração falhar, o e-mail segue sem ele
  const pdf = await buildTicketsPdfAttachment(
    { buyerName: issued.name, buyerEmail: issued.email, tickets: tickets.map((t) => ({ ...t, kind: 'paid' as const })) },
    issued.orderId
  );

  const emailRes = await sendTicketEmail({
    to: issued.email,
    name: issued.name,
    orderId: issued.orderId,
    tickets,
    kind: 'paid',
    receiptUrl: issued.receiptUrl,
    pdf,
  });

  if (!emailRes.success) {
    // Os ingressos já estão emitidos no banco; só o e-mail falhou. O admin reenvia pelo painel.
    console.error(`[PAGAMENTO] Falha ao enviar ingressos do pedido ${issued.orderId} para ${issued.email}`);
    await logNotification({
      level: 'error',
      kind: 'ticket',
      message: `PAGAMENTO CONFIRMADO mas os ingressos do pedido de ${issued.name} (${issued.email}) NÃO chegaram. Reenvie pelo painel.`,
      email: issued.email,
      orderId: issued.orderId,
      errorCode: emailRes.errorCode ?? 'send_failed',
      meta: { codes: tickets.map((t) => t.ticket_code), quotaExceeded: emailRes.quotaExceeded },
    });
  }
}
