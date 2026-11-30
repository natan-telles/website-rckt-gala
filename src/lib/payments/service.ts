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
  | 'reversed'           // estorno/chargeback: pedido e ingressos revogados
  | 'amount_mismatch'    // valor pago menor que o do pedido
  | 'not_found';

export interface ConfirmResult {
  status: ConfirmStatus;
  orderId?: string | null;
  tickets?: PublicTicket[];
  /** true quando a consulta ao gateway foi pulada por limite de frequência */
  throttled?: boolean;
  issued?: {
    orderId: string;
    name: string;
    email: string | null;
    access: TicketAccess;
    receiptUrl: string | null;
  };
}

export interface ConfirmOptions {
  /**
   * Intervalo mínimo entre consultas ao gateway para o mesmo pedido (polling da tela).
   * 0 = sempre consulta (webhook). Padrão: 30 s.
   */
  throttleMs?: number;
}

const DEFAULT_THROTTLE_MS = 30_000;

interface RevokeRpcResult {
  success: boolean;
  error?: string;
  already_revoked?: boolean;
  order_id?: string;
  buyer_name?: string;
  buyer_email?: string | null;
  codes?: string[];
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
  provider: PaymentProvider = getPaymentProvider(),
  options: ConfirmOptions = {}
): Promise<ConfirmResult> {
  if (ref.orderId && !isUuid(ref.orderId)) return { status: 'not_found' };

  const supabase = createAdminClient();
  const throttleMs = options.throttleMs ?? DEFAULT_THROTTLE_MS;

  // Antes de bater no gateway, olha o banco: pedido já fechado, reserva vencida
  // ou consulta recente demais resolvem sem gastar chamada do Mercado Pago.
  if (ref.orderId) {
    const local = await resolveLocally(ref.orderId, throttleMs);
    if (local) return local;
  }

  const verified = await provider.verifyPayment(ref);

  if (!verified.paid && verified.reversed) {
    return revokeReversedPayment(verified.orderId ?? ref.orderId, ref.transactionId, verified.rawStatus ?? 'reversed');
  }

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

// Resolve pelo banco quando dá: pedido fechado, reserva vencida ou consulta recente.
// Devolve null quando o gateway precisa ser consultado (e já registra a consulta).
async function resolveLocally(orderId: string, throttleMs: number): Promise<ConfirmResult | null> {
  const supabase = createAdminClient();

  const { data: order, error } = await supabase
    .from('orders')
    .select('id, status, reserved_until, gateway_checked_at')
    .eq('id', orderId)
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!order) return { status: 'not_found' };

  if (order.status === 'paid' || order.status === 'duplicate') {
    const { data: tickets } = await supabase
      .from('tickets')
      .select('attendee_name, ticket_code, access')
      .eq('order_id', orderId)
      .eq('status', 'issued')
      .order('created_at', { ascending: true })
      .returns<PublicTicket[]>();
    return { status: order.status === 'paid' ? 'already_confirmed' : 'duplicate', orderId, tickets: tickets ?? [] };
  }

  if (order.status === 'refunded') return { status: 'reversed', orderId };

  if (throttleMs <= 0) return null;

  // Cancelado ou expirado: o Pix/preferência já venceu no gateway, não há o que consultar
  const expired = order.reserved_until ? Date.parse(order.reserved_until) <= Date.now() : false;
  if (order.status !== 'pending' || expired) return { status: 'not_paid', orderId, throttled: true };

  const lastCheck = order.gateway_checked_at ? Date.parse(order.gateway_checked_at) : 0;
  if (Date.now() - lastCheck < throttleMs) return { status: 'not_paid', orderId, throttled: true };

  await supabase.from('orders').update({ gateway_checked_at: new Date().toISOString() }).eq('id', orderId);
  return null;
}

// Estorno ou chargeback confirmado no gateway: revoga pedido e ingressos (idempotente)
async function revokeReversedPayment(orderId: string | null, transactionId: string, reason: string): Promise<ConfirmResult> {
  if (!orderId || !isUuid(orderId)) return { status: 'not_found' };

  const supabase = createAdminClient();
  const { data, error } = await supabase.rpc('revoke_payment', {
    p_order_id: orderId,
    p_reason: reason,
    p_transaction_id: transactionId,
  });
  if (error) throw new Error(error.message);

  const result = data as RevokeRpcResult | null;
  if (!result?.success) {
    // Pedido nunca chegou a ser pago (ex.: Pix cancelado antes de pagar): nada a revogar
    return result?.error === 'order_not_found' ? { status: 'not_found' } : { status: 'not_paid', orderId };
  }

  if (!result.already_revoked) {
    await logNotification({
      level: 'warn',
      kind: 'order',
      message: `ESTORNO no gateway (${reason}): pedido de ${result.buyer_name ?? orderId} revogado, ingressos ${(result.codes ?? []).join(', ') || 'nenhum'} cancelados.`,
      orderId,
      email: result.buyer_email ?? null,
      meta: { transactionId, reason, codes: result.codes },
    });
  }

  return { status: 'reversed', orderId };
}

/** Marca reservas vencidas como expiradas (chamada pelas listagens do admin e do site) */
export async function expireStaleOrders() {
  try {
    await createAdminClient().rpc('expire_stale_orders');
  } catch (err) {
    console.warn('[PAGAMENTO] expire_stale_orders falhou:', err);
  }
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
