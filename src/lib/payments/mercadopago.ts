import { createHmac, timingSafeEqual } from 'crypto';
import { PaymentProvider, PaymentReference } from './types';

// Dois fluxos no mesmo provedor:
// - Pix: Checkout Transparente via API Orders — o QR (copia-e-cola) é exibido no nosso site.
//   Docs: https://www.mercadopago.com.br/developers/pt/docs/checkout-api-orders/payment-integration/pix
// - Cartão: Checkout Pro — o comprador é levado à página do Mercado Pago (cartão em até N parcelas,
//   saldo em conta) e volta para /pagamento/retorno. Docs: https://www.mercadopago.com.br/developers/pt/docs/checkout-pro/landing
// Webhook (painel > Suas integrações > Webhooks): eventos "Order" (Pix) e "Pagamentos" (cartão), assinados com x-signature.
const API_URL = 'https://api.mercadopago.com';

function getAccessToken() {
  const token = process.env.MERCADO_PAGO_ACCESS_TOKEN?.trim();
  if (!token) {
    throw new Error('Missing MERCADO_PAGO_ACCESS_TOKEN environment variable.');
  }
  return token;
}

function asString(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function toCents(value: unknown) {
  const amount = Number(value);
  return Number.isFinite(amount) ? Math.round(amount * 100) : 0;
}

async function request(method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown, idempotencyKey?: string) {
  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${getAccessToken()}`,
      'Content-Type': 'application/json',
      ...(idempotencyKey ? { 'X-Idempotency-Key': idempotencyKey } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
    signal: AbortSignal.timeout(10_000),
  });

  const text = await res.text();
  let data: Record<string, unknown> | null = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = null;
  }

  return { ok: res.ok, status: res.status, data, text };
}

// Sufixo da chave de idempotência: distingue tentativas de cobrança do mesmo pedido
function attemptNonce() {
  return Date.now().toString(36);
}

function firstPayment(order: Record<string, unknown> | null) {
  const transactions = order?.transactions as { payments?: Record<string, unknown>[] } | undefined;
  return transactions?.payments?.[0] ?? null;
}

// ------------------------------------------------------------------------------
// Cartão: Checkout Pro (preferência de pagamento + página hospedada)
// ------------------------------------------------------------------------------
function splitPhone(phone: string) {
  const digits = phone.replace(/\D/g, '');
  const local = digits.startsWith('55') && digits.length > 11 ? digits.slice(2) : digits;
  return { area_code: local.slice(0, 2), number: local.slice(2) };
}

function isoWithOffset(date: Date) {
  // O Mercado Pago exige data com fuso explícito (ex.: 2026-11-28T14:00:00.000-03:00)
  const pad = (n: number) => String(n).padStart(2, '0');
  const offsetMin = -date.getTimezoneOffset();
  const sign = offsetMin >= 0 ? '+' : '-';
  const abs = Math.abs(offsetMin);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.000${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

async function createCardCheckout(input: {
  orderId: string;
  amount: number;
  customer: { name: string; email: string; phone: string };
  expiresInMinutes: number;
  maxInstallments: number;
  description: string;
  redirectUrl: string;
  webhookUrl: string;
}) {
  const [firstName, ...rest] = input.customer.name.trim().split(/\s+/);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + Math.max(30, input.expiresInMinutes) * 60_000);
  const isHttps = input.redirectUrl.startsWith('https://');

  const res = await request(
    'POST',
    '/checkout/preferences',
    {
      items: [
        {
          id: input.orderId,
          title: input.description,
          description: "Ingresso Rocket Gala 26'",
          category_id: 'tickets',
          quantity: 1,
          currency_id: 'BRL',
          unit_price: input.amount,
        },
      ],
      payer: {
        name: firstName,
        surname: rest.join(' ') || undefined,
        email: input.customer.email,
        phone: splitPhone(input.customer.phone),
      },
      external_reference: input.orderId,
      // Só cartão (e saldo em conta): Pix tem fluxo próprio no site, boleto não cabe em ingresso
      payment_methods: {
        excluded_payment_types: [{ id: 'ticket' }, { id: 'bank_transfer' }, { id: 'atm' }],
        installments: Math.max(1, input.maxInstallments),
        default_installments: 1,
      },
      // Sem estados intermediários: aprovado ou recusado (ingresso não pode ficar "em análise")
      binary_mode: true,
      back_urls: { success: input.redirectUrl, pending: input.redirectUrl, failure: `${input.redirectUrl}?falha=1` },
      // auto_return exige back_url https (em dev local o comprador clica em "voltar ao site")
      ...(isHttps ? { auto_return: 'approved' } : {}),
      notification_url: input.webhookUrl,
      statement_descriptor: 'ROCKET GALA',
      expires: true,
      expiration_date_from: isoWithOffset(now),
      expiration_date_to: isoWithOffset(expiresAt),
      metadata: { order_id: input.orderId },
    },
    `pref-${input.orderId}-${attemptNonce()}`
  );

  if (!res.ok) {
    throw new Error(`Mercado Pago /checkout/preferences respondeu ${res.status}: ${res.text.slice(0, 500)}`);
  }

  const checkoutUrl = asString(res.data?.init_point);
  const preferenceId = asString(res.data?.id);
  if (!checkoutUrl || !preferenceId) {
    throw new Error(`Mercado Pago não retornou o link do checkout: ${res.text.slice(0, 500)}`);
  }

  return { checkoutUrl, pixCode: null, providerRef: preferenceId };
}

async function verifyCardPayment(ref: PaymentReference) {
  const res = await request('GET', `/v1/payments/${encodeURIComponent(ref.transactionId)}`);

  if (res.status === 404) {
    return { paid: false, orderId: null, amountCents: 0, paidAmountCents: 0, captureMethod: null };
  }
  if (!res.ok) {
    throw new Error(`Mercado Pago /v1/payments/${ref.transactionId} respondeu ${res.status}: ${res.text.slice(0, 300)}`);
  }

  const payment = res.data;
  const status = asString(payment?.status);
  const statusDetail = asString(payment?.status_detail);
  const paid = status === 'approved';
  const details = payment?.transaction_details as Record<string, unknown> | undefined;
  const installments = Number(payment?.installments) || 1;
  const typeId = asString(payment?.payment_type_id) ?? 'card';

  return {
    paid,
    orderId: asString(payment?.external_reference),
    // Valor que o comprador pagou (com juros das parcelas, se houver) — nunca menor que o pedido
    amountCents: paid ? toCents(payment?.transaction_amount) : 0,
    paidAmountCents: paid ? toCents(details?.total_paid_amount ?? payment?.transaction_amount) : 0,
    captureMethod: paid ? `${typeId}${installments > 1 ? ` ${installments}x` : ''}` : 'card',
    reversed: isReversed(status, statusDetail),
    rawStatus: [status, statusDetail].filter(Boolean).join('/') || null,
  };
}

// Estorno (total ou parcial) ou chargeback: o pedido deixa de valer
function isReversed(status: string | null, statusDetail: string | null) {
  const s = `${status ?? ''} ${statusDetail ?? ''}`.toLowerCase();
  return /refund|charged?_?back|chargeback/.test(s);
}

// Cancela uma preferência do Checkout Pro ainda não paga (expira na hora)
async function cancelCardCheckout(preferenceId: string) {
  const now = new Date();
  const res = await request('PUT', `/checkout/preferences/${encodeURIComponent(preferenceId)}`, {
    expires: true,
    expiration_date_from: isoWithOffset(new Date(now.getTime() - 60_000)),
    expiration_date_to: isoWithOffset(now),
  });
  if (!res.ok) throw new Error(`Mercado Pago PUT /checkout/preferences respondeu ${res.status}: ${res.text.slice(0, 300)}`);
}

// Cancela uma order Pix ainda não paga (o QR deixa de aceitar pagamento)
async function cancelPixOrder(mpOrderId: string) {
  const res = await request('POST', `/v1/orders/${encodeURIComponent(mpOrderId)}/cancel`, undefined, `cancel-${mpOrderId}`);
  // 409/400 = já paga, já cancelada ou expirada: nada a fazer
  if (!res.ok && res.status !== 409 && res.status !== 400 && res.status !== 404) {
    throw new Error(`Mercado Pago /v1/orders/${mpOrderId}/cancel respondeu ${res.status}: ${res.text.slice(0, 300)}`);
  }
}

export const mercadoPagoProvider: PaymentProvider = {
  name: 'mercadopago',

  async cancelCheckout({ providerRef, paymentMethod }) {
    if (paymentMethod === 'card') return cancelCardCheckout(providerRef);
    return cancelPixOrder(providerRef);
  },

  async createCheckout({ orderId, amountCents, customer, expiresInMinutes, paymentMethod = 'pix', maxInstallments = 1, description, redirectUrl, webhookUrl }) {
    const amount = (amountCents / 100).toFixed(2);

    if (paymentMethod === 'card') {
      return createCardCheckout({ orderId, amount: Number(amount), customer, expiresInMinutes, maxInstallments, description, redirectUrl, webhookUrl });
    }

    // Credenciais de teste: pagador "APRO" faz o Mercado Pago aprovar o Pix automaticamente
    const payer = process.env.MERCADO_PAGO_TEST_MODE === 'true'
      ? { email: 'test_user_br@testuser.com', first_name: 'APRO' }
      : { email: customer.email, first_name: customer.name.split(' ')[0] };

    const res = await request(
      'POST',
      '/v1/orders',
      {
        type: 'online',
        processing_mode: 'automatic',
        total_amount: amount,
        external_reference: orderId,
        payer,
        transactions: {
          payments: [
            {
              amount,
              payment_method: { id: 'pix', type: 'bank_transfer' },
              // Pix vence junto com a reserva (mínimo aceito pelo Mercado Pago: 30 min)
              expiration_time: `PT${Math.max(30, expiresInMinutes)}M`,
            },
          ],
        },
      },
      // Uma chave por tentativa: ao trocar Pix -> cartão -> Pix o pedido precisa de uma order nova
      // (a anterior foi cancelada). Cobrança duplicada é evitada no create_order (reaproveita o Pix
      // pendente) e na gravação condicional do provider_ref em /api/checkout (cancela a perdedora).
      `${orderId}-${attemptNonce()}`
    );

    if (!res.ok) {
      throw new Error(`Mercado Pago /v1/orders respondeu ${res.status}: ${res.text.slice(0, 500)}`);
    }

    const pixPaymentMethod = firstPayment(res.data)?.payment_method as Record<string, unknown> | undefined;
    const pixCode = asString(pixPaymentMethod?.qr_code);
    const mpOrderId = asString(res.data?.id);

    if (!pixCode || !mpOrderId) {
      throw new Error(`Mercado Pago não retornou o Pix: ${res.text.slice(0, 500)}`);
    }

    return { checkoutUrl: null, pixCode, providerRef: mpOrderId };
  },

  async verifyPayment(ref) {
    if (ref.captureMethod === 'card') return verifyCardPayment(ref);

    const res = await request('GET', `/v1/orders/${encodeURIComponent(ref.transactionId)}`);

    // Ex: notificação de teste do painel com ID inexistente
    if (res.status === 404) {
      return { paid: false, orderId: null, amountCents: 0, paidAmountCents: 0, captureMethod: null };
    }

    if (!res.ok) {
      throw new Error(`Mercado Pago /v1/orders/${ref.transactionId} respondeu ${res.status}: ${res.text.slice(0, 300)}`);
    }

    const order = res.data;
    const payment = firstPayment(order);
    const status = asString(order?.status);
    const statusDetail = asString(order?.status_detail);
    const paid = status === 'processed' && statusDetail === 'accredited';

    return {
      paid,
      orderId: asString(order?.external_reference),
      amountCents: paid ? toCents(order?.total_paid_amount ?? payment?.paid_amount ?? order?.total_amount) : 0,
      paidAmountCents: paid ? toCents(order?.total_paid_amount ?? payment?.paid_amount ?? order?.total_amount) : 0,
      captureMethod: asString((payment?.payment_method as Record<string, unknown> | undefined)?.id) ?? 'pix',
      reversed: isReversed(status, statusDetail) || isReversed(asString(payment?.status), asString(payment?.status_detail)),
      rawStatus: [status, statusDetail].filter(Boolean).join('/') || null,
    };
  },

  // Assinatura HMAC-SHA256: manifest "id:<data.id>;request-id:<x-request-id>;ts:<ts>;"
  isAuthenticWebhook({ headers, searchParams }) {
    const secret = process.env.MERCADO_PAGO_WEBHOOK_SECRET?.trim();
    if (!secret) {
      console.warn('[WEBHOOK mercadopago] MERCADO_PAGO_WEBHOOK_SECRET não configurado: assinatura não validada.');
      return true;
    }

    let ts: string | null = null;
    let hash: string | null = null;
    for (const part of (headers.get('x-signature') || '').split(',')) {
      const eq = part.indexOf('=');
      if (eq === -1) continue;
      const key = part.slice(0, eq).trim();
      const value = part.slice(eq + 1).trim();
      if (key === 'ts') ts = value;
      if (key === 'v1') hash = value;
    }
    if (!ts || !hash) return false;

    const dataId = (searchParams.get('data.id') || '').toLowerCase();
    const requestId = headers.get('x-request-id') || '';

    const parts: string[] = [];
    if (dataId) parts.push(`id:${dataId}`);
    if (requestId) parts.push(`request-id:${requestId}`);
    parts.push(`ts:${ts}`);
    const manifest = parts.join(';') + ';';

    const computed = createHmac('sha256', secret).update(manifest).digest('hex');
    return computed.length === hash.length && timingSafeEqual(Buffer.from(computed), Buffer.from(hash));
  },

  parseWebhook({ body, searchParams }) {
    const payload = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    const type = asString(payload.type) ?? searchParams.get('type') ?? searchParams.get('topic');
    const data = payload.data as Record<string, unknown> | undefined;
    const dataId = asString(data?.id) ?? asString(searchParams.get('data.id')) ?? asString(searchParams.get('id'));
    if (!dataId) return null;

    // Checkout Pro (cartão): evento "payment" com o id do pagamento
    if (type === 'payment') {
      return { orderId: null, transactionId: dataId, providerRef: dataId, receiptUrl: null, captureMethod: 'card' };
    }

    // API Orders (Pix): evento "order"
    if (type !== 'order') return null;
    return {
      orderId: asString(data?.external_reference),
      transactionId: dataId,
      providerRef: dataId,
      receiptUrl: null,
      captureMethod: 'pix',
    };
  },

  // Polling da página de checkout: ?order_nsu=<nosso pedido>&payment_id=<order do Mercado Pago>
  parseReturnParams(params): PaymentReference | null {
    // Volta do Checkout Pro (cartão): ?payment_id=<pagamento>&external_reference=<pedido>&preference_id=...
    if (params.get('preference_id') || params.get('collection_id')) {
      const orderId = asString(params.get('external_reference'));
      const paymentId = asString(params.get('payment_id')) ?? asString(params.get('collection_id'));
      if (!orderId || !paymentId || paymentId === 'null') return null;
      return { orderId, transactionId: paymentId, providerRef: paymentId, receiptUrl: null, captureMethod: 'card' };
    }

    // Polling da tela do Pix: ?order_nsu=<nosso pedido>&payment_id=<order do Mercado Pago>
    const orderId = asString(params.get('order_nsu'));
    const mpOrderId = asString(params.get('payment_id'));
    if (!orderId || !mpOrderId) return null;

    return { orderId, transactionId: mpOrderId, providerRef: mpOrderId, receiptUrl: null, captureMethod: 'pix' };
  },
};
