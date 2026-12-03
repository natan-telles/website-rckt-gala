import { NextRequest, NextResponse, after } from 'next/server';
import { getPaymentProvider, isSupabaseConfigured } from '@/lib/payments';
import { confirmOrderPayment, isUuid, notifyTicketsIssued } from '@/lib/payments/service';
import { clientIp, rateLimit, tooManyRequests } from '@/lib/rate-limit';

// Chamado pelo polling da tela do Pix e pela página /pagamento/retorno.
// Garante a emissão dos ingressos mesmo se o webhook atrasar ou falhar.
// O gateway só é consultado a cada 30 s por pedido (ver confirmOrderPayment); o resto
// resolve no banco, então o polling pode ser frequente sem estourar a cota do Mercado Pago.
export async function POST(req: NextRequest) {
  // Por IP só contra scripts: operadoras de celular compartilham IP entre muitos compradores,
  // então o limite que importa é por pedido (abaixo), senão um pico de vendas derruba o polling.
  const ipLimit = rateLimit(`confirm-ip:${clientIp(req)}`, 2000, 10 * 60 * 1000);
  if (!ipLimit.allowed) return tooManyRequests(ipLimit);

  try {
    const { query } = (await req.json()) as { query?: string };

    if (!isSupabaseConfigured()) {
      return NextResponse.json({ success: false, error: 'Supabase não está configurado.' }, { status: 500 });
    }

    const provider = getPaymentProvider();
    const ref = provider.parseReturnParams(new URLSearchParams(query || ''));

    if (!ref) {
      return NextResponse.json({ success: false, error: 'Dados de pagamento ausentes.' }, { status: 400 });
    }

    if (ref.orderId && !isUuid(ref.orderId)) {
      return NextResponse.json({ success: false, error: 'Pedido inválido.' }, { status: 400 });
    }

    // Limite por pedido contra cliente mal comportado (não contra scripts: o gateway já é
    // consultado no máximo a cada 30 s por pedido). Polling a cada 6 s = ~100 em 10 min;
    // folga para duas abas abertas no mesmo Pix e para a consulta extra ao voltar à aba.
    const orderLimit = rateLimit(`confirm:${ref.orderId ?? ref.transactionId.slice(0, 64)}`, 400, 10 * 60 * 1000);
    if (!orderLimit.allowed) return tooManyRequests(orderLimit);

    const result = await confirmOrderPayment(ref, provider);
    after(() => notifyTicketsIssued(result));

    return NextResponse.json({
      success: true,
      data: { status: result.status, orderId: result.orderId ?? ref.orderId ?? null, tickets: result.tickets ?? [] },
    });
  } catch (err) {
    console.error('Checkout Confirm Error:', err);
    return NextResponse.json({ success: false, error: 'Erro ao verificar pagamento.' }, { status: 500 });
  }
}
