import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { getPaymentProvider, isSupabaseConfigured } from '@/lib/payments';
import { getWebhookUrl, isUuid } from '@/lib/payments/service';
import { getAppUrl } from '@/lib/app-url';
import { FALLBACK_PRODUCTS } from '@/lib/products';
import { CARD_MAX_INSTALLMENTS, MAX_AGE, MIN_AGE, RESERVATION_MINUTES } from '@/lib/event';
import { clientIp, rateLimit, tooManyRequests } from '@/lib/rate-limit';
import { COUPON_ERRORS, COUPON_RATE_LIMIT, couponRateKey, isValidCouponCode, normalizeCouponCode } from '@/lib/coupons';
import type { CheckoutInput, PublicTicket, TicketAccess, PaymentMethod } from '@/types/database';

interface CreateOrderResult {
  success: boolean;
  error?: string;
  expected?: number;
  reused?: boolean;
  /** Cobrança anterior quando o comprador trocou Pix <-> cartão (cancelada no gateway) */
  previous_provider_ref?: string | null;
  previous_payment_method?: PaymentMethod | null;
  order_id: string;
  /** Valor cobrado: já com o desconto do cupom */
  amount_cents: number;
  discount_cents?: number;
  coupon_code?: string | null;
  reserved_until: string;
  checkout_url: string | null;
  pix_code: string | null;
  provider_ref: string | null;
  product_name: string;
  quantity: number;
}

export interface PixPayload {
  orderId: string;
  code: string;
  paymentId: string | null;
  expiresAt: string;
}

// Pix direto no site: dados para exibir o QR e acompanhar o pagamento
function pixPayload(orderId: string, pixCode: string, paymentId: string | null, reservedUntil: string): PixPayload {
  return { orderId, code: pixCode, paymentId, expiresAt: reservedUntil };
}

const CREATE_ERRORS: Record<string, { status: number; message: string }> = {
  missing_fields: { status: 400, message: 'Nome, WhatsApp e e-mail são obrigatórios.' },
  product_unavailable: { status: 409, message: 'Este ingresso não está mais à venda.' },
  sales_closed: { status: 409, message: 'As vendas deste ingresso foram encerradas.' },
  sold_out: { status: 409, message: 'Ingressos esgotados. Vagas de Pix não pagos voltam em até 30 minutos.' },
  card_unavailable: { status: 400, message: 'Este ingresso não aceita cartão. Pague via Pix.' },
  attendee_names_required: { status: 400, message: 'Informe o nome de cada convidado.' },
  ...COUPON_ERRORS,
};

export type OrderSummaryStatus = 'pending' | 'paid' | 'expired' | 'cancelled' | 'duplicate';

export interface OrderSummary {
  orderId: string;
  status: OrderSummaryStatus;
  buyerName: string;
  buyerEmail: string | null;
  productName: string;
  quantity: number;
  access: TicketAccess;
  amountCents: number;
  attendeeNames: string[];
  reservedUntil: string | null;
  pix: PixPayload | null;
  checkoutUrl: string | null;
  tickets: PublicTicket[];
  receiptUrl: string | null;
}

// Resumo do pedido para a página /pedido/[id]
export async function GET(req: NextRequest) {
  const orderId = req.nextUrl.searchParams.get('order') || '';

  if (!isUuid(orderId)) {
    return NextResponse.json({ success: false, error: 'Link de pedido inválido.' }, { status: 400 });
  }

  if (!isSupabaseConfigured()) {
    return NextResponse.json({ success: false, error: 'Supabase não está configurado.' }, { status: 500 });
  }

  try {
    const supabase = createAdminClient();

    const { data: order, error } = await supabase
      .from('orders')
      .select('id, status, buyer_name, buyer_email, quantity, access, amount_cents, attendee_names, reserved_until, pix_code, provider_ref, checkout_url, receipt_url, ticket_products(name)')
      .eq('id', orderId)
      .maybeSingle();

    if (error) return NextResponse.json({ success: false, error: error.message }, { status: 500 });
    if (!order) return NextResponse.json({ success: false, error: 'Pedido não encontrado.' }, { status: 404 });

    const product = order.ticket_products as unknown as { name: string } | null;
    let status = order.status as OrderSummaryStatus;
    // Reserva vencida sem pagamento: mostra como expirado (o banco marca na próxima compra)
    if (status === 'pending' && order.reserved_until && Date.parse(order.reserved_until) <= Date.now()) {
      status = 'expired';
    }

    let tickets: PublicTicket[] = [];
    if (status === 'paid' || status === 'duplicate') {
      const { data } = await supabase
        .from('tickets')
        .select('attendee_name, ticket_code, access')
        .eq('order_id', orderId)
        .eq('status', 'issued')
        .order('created_at', { ascending: true })
        .returns<PublicTicket[]>();
      tickets = data ?? [];
    }

    const summary: OrderSummary = {
      orderId: order.id,
      status,
      buyerName: order.buyer_name,
      buyerEmail: order.buyer_email,
      productName: product?.name ?? 'Ingresso',
      quantity: order.quantity,
      access: order.access,
      amountCents: order.amount_cents,
      attendeeNames: order.attendee_names ?? [],
      reservedUntil: order.reserved_until,
      pix: status === 'pending' && order.pix_code ? pixPayload(order.id, order.pix_code, order.provider_ref, order.reserved_until) : null,
      checkoutUrl: status === 'pending' ? order.checkout_url : null,
      tickets,
      receiptUrl: order.receipt_url,
    };

    return NextResponse.json({ success: true, data: summary });
  } catch (err) {
    console.error('Checkout GET Error:', err);
    return NextResponse.json({ success: false, error: 'Erro interno no servidor' }, { status: 500 });
  }
}

function validate(body: CheckoutInput) {
  const buyerName = (body.buyerName ?? '').trim();
  const phone = (body.phone ?? '').replace(/\D/g, '');
  const email = (body.email ?? '').trim().toLowerCase();
  const attendeeNames = (body.attendeeNames ?? []).map((n) => (n ?? '').trim()).filter(Boolean);

  if (!body.productId || !isUuid(body.productId)) return 'Escolha um ingresso.';
  if (buyerName.length < 3) return 'Informe seu nome completo.';
  if (phone.length < 10 || phone.length > 13) return 'Informe um WhatsApp válido com DDD.';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return 'Informe um e-mail válido.';
  if (body.age !== undefined && body.age !== null && String(body.age).trim() !== '') {
    const parsed = Number(body.age);
    if (!Number.isInteger(parsed) || parsed < (MIN_AGE ?? 1) || parsed > MAX_AGE) {
      return MIN_AGE ? `O evento é para quem tem ${MIN_AGE} anos ou mais.` : 'Idade inválida.';
    }
  }
  const paymentMethod: PaymentMethod = body.paymentMethod === 'card' ? 'card' : 'pix';

  // Cupom informado e malformado é erro (nunca ignorado em silêncio); vazio = sem cupom
  const rawCoupon = typeof body.couponCode === 'string' ? body.couponCode.trim() : '';
  const couponCode = normalizeCouponCode(rawCoupon);
  if (rawCoupon && !isValidCouponCode(couponCode)) return COUPON_ERRORS.coupon_invalid.message;

  return { buyerName, phone, email, attendeeNames, paymentMethod, couponCode: couponCode || null };
}

// Cria o pedido (reserva por 30 min) e gera o Pix no gateway
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as CheckoutInput;
    const parsed = validate(body);
    if (typeof parsed === 'string') {
      return NextResponse.json({ success: false, error: parsed }, { status: 400 });
    }

    // Sem Supabase (dev local): simula o pedido para a tela funcionar
    if (!isSupabaseConfigured()) {
      const product = FALLBACK_PRODUCTS.find((p) => p.id === body.productId);
      if (!product) return NextResponse.json({ success: false, error: 'Ingresso não encontrado.' }, { status: 404 });
      const names = parsed.attendeeNames.length ? parsed.attendeeNames : [parsed.buyerName];
      if (names.length !== product.quantity) {
        return NextResponse.json({ success: false, error: 'Informe o nome de cada convidado.' }, { status: 400 });
      }
      if (parsed.couponCode) {
        return NextResponse.json({ success: false, error: 'Cupom indisponível no modo de demonstração.' }, { status: 503 });
      }
      const expiresAt = new Date(Date.now() + RESERVATION_MINUTES * 60_000).toISOString();
      const amountCents = parsed.paymentMethod === 'card' ? (product.card_price_cents ?? product.price_cents) : product.price_cents;
      return NextResponse.json({
        success: true,
        simulated: true,
        data: {
          orderId: crypto.randomUUID(),
          amountCents,
          pix: { orderId: 'simulado', code: '00020126SIMULADO-SEM-SUPABASE-CONFIGURADO5204000053039865802BR', paymentId: null, expiresAt },
        },
      });
    }

    // Cupom: freia tentativa em massa de códigos (balde próprio, folgado; só conta quando há código,
    // então compra normal não é afetada). O CheckoutModal trata este 429 como falha do cupom.
    if (parsed.couponCode) {
      const limit = rateLimit(couponRateKey('checkout', clientIp(req)), COUPON_RATE_LIMIT.attempts, COUPON_RATE_LIMIT.windowMs);
      if (!limit.allowed) return tooManyRequests(limit, 'Muitas tentativas com cupom. Aguarde um pouco ou pague sem o cupom.');
    }

    const provider = getPaymentProvider();
    const supabase = createAdminClient();

    const { data, error } = await supabase.rpc('create_order', {
      p_product_id: body.productId,
      p_buyer_name: parsed.buyerName,
      p_buyer_phone: parsed.phone,
      p_buyer_email: parsed.email,
      p_attendee_names: parsed.attendeeNames.length ? parsed.attendeeNames : [parsed.buyerName],
      p_source: (body.source ?? 'direct').trim().slice(0, 60) || 'direct',
      p_provider: provider.name,
      p_reservation_minutes: RESERVATION_MINUTES,
      p_age: body.age ? Number(body.age) : null,
      p_instagram: body.instagram?.trim() || null,
      p_payment_method: parsed.paymentMethod,
      // Só com cupom: sem código a chamada é igual à de antes (funciona mesmo se o deploy sair antes da migração)
      ...(parsed.couponCode ? { p_coupon_code: parsed.couponCode } : {}),
    });

    if (error) {
      return NextResponse.json({ success: false, error: error.message }, { status: 500 });
    }

    const order = data as CreateOrderResult | null;
    if (!order?.success) {
      const known = CREATE_ERRORS[order?.error ?? ''] ?? { status: 500, message: 'Não foi possível criar o pedido.' };
      return NextResponse.json({ success: false, error: known.message, code: order?.error }, { status: known.status });
    }

    const base = { orderId: order.order_id, amountCents: order.amount_cents, discountCents: order.discount_cents ?? 0 };

    // Trocou de Pix para cartão (ou vice-versa): cancela a cobrança antiga para o
    // comprador não conseguir pagar as duas. Melhor esforço: se falhar, um segundo
    // pagamento no mesmo pedido fica registrado no gateway e precisa de estorno manual.
    if (order.previous_provider_ref && order.previous_payment_method && provider.cancelCheckout) {
      try {
        await provider.cancelCheckout({ providerRef: order.previous_provider_ref, paymentMethod: order.previous_payment_method });
      } catch (err) {
        console.warn(`[CHECKOUT] Não cancelou a cobrança antiga ${order.previous_provider_ref} do pedido ${order.order_id}:`, err);
      }
    }

    if (order.checkout_url) {
      return NextResponse.json({ success: true, data: { ...base, checkoutUrl: order.checkout_url } });
    }

    if (order.pix_code) {
      return NextResponse.json({
        success: true,
        data: { ...base, pix: pixPayload(order.order_id, order.pix_code, order.provider_ref, order.reserved_until) },
      });
    }

    if (order.reused) {
      // Outra requisição do mesmo comprador ainda está gerando o Pix
      return NextResponse.json(
        { success: false, error: 'Seu Pix está sendo gerado. Tente novamente em instantes.', code: 'generating' },
        { status: 409 }
      );
    }

    try {
      const checkout = await provider.createCheckout({
        orderId: order.order_id,
        amountCents: order.amount_cents,
        paymentMethod: parsed.paymentMethod,
        maxInstallments: CARD_MAX_INSTALLMENTS,
        description: `${order.product_name} · Rocket Gala 26'`,
        expiresInMinutes: RESERVATION_MINUTES,
        customer: { name: parsed.buyerName, email: parsed.email, phone: parsed.phone },
        redirectUrl: `${getAppUrl(req.nextUrl.origin)}/pagamento/retorno`,
        webhookUrl: getWebhookUrl(provider.name, req.nextUrl.origin),
      });

      // Grava a cobrança só se o pedido ainda está esperando por ela com esta forma de
      // pagamento e este valor. Se outra aba trocou o método ou o cupom enquanto o gateway
      // respondia, esta cobrança perdeu a corrida: é cancelada para não ficar um segundo QR vivo
      // (ou um valor errado) no mesmo pedido.
      const { data: claimed, error: claimError } = await supabase
        .from('orders')
        .update({ checkout_url: checkout.checkoutUrl, pix_code: checkout.pixCode, provider_ref: checkout.providerRef })
        .eq('id', order.order_id)
        .eq('payment_method', parsed.paymentMethod)
        .eq('amount_cents', order.amount_cents)
        .is('provider_ref', null)
        .select('id');

      if (claimError || !claimed?.length) {
        if (provider.cancelCheckout && checkout.providerRef) {
          try {
            await provider.cancelCheckout({ providerRef: checkout.providerRef, paymentMethod: parsed.paymentMethod });
          } catch (err) {
            console.warn(`[CHECKOUT] Não cancelou a cobrança perdedora ${checkout.providerRef} do pedido ${order.order_id}:`, err);
          }
        }
        if (claimError) throw new Error(claimError.message);
        return NextResponse.json(
          { success: false, error: 'Seu pedido foi alterado em outra aba. Tente novamente.', code: 'generating' },
          { status: 409 }
        );
      }

      if (checkout.pixCode) {
        return NextResponse.json({
          success: true,
          data: { ...base, pix: pixPayload(order.order_id, checkout.pixCode, checkout.providerRef, order.reserved_until) },
        });
      }

      return NextResponse.json({ success: true, data: { ...base, checkoutUrl: checkout.checkoutUrl } });
    } catch (err) {
      // Libera a vaga se o gateway falhar
      await supabase.from('orders').update({ status: 'cancelled' }).eq('id', order.order_id);
      console.error('Erro ao criar checkout no gateway:', err);
      return NextResponse.json(
        { success: false, error: 'Não foi possível gerar o Pix. Tente novamente.' },
        { status: 502 }
      );
    }
  } catch (err) {
    console.error('Checkout POST Error:', err);
    return NextResponse.json({ success: false, error: 'Erro interno no servidor' }, { status: 500 });
  }
}
