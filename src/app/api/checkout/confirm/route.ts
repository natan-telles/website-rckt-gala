import { NextRequest, NextResponse, after } from 'next/server';
import { getPaymentProvider, isSupabaseConfigured } from '@/lib/payments';
import { confirmOrderPayment, notifyTicketsIssued } from '@/lib/payments/service';
import { clientIp, rateLimit, tooManyRequests } from '@/lib/rate-limit';

// Chamado pelo polling da tela do Pix e pela página /pagamento/retorno.
// Garante a emissão dos ingressos mesmo se o webhook atrasar ou falhar.
// O gateway só é consultado a cada 30 s por pedido (ver confirmOrderPayment); o resto
// resolve no banco, então o polling pode ser frequente sem estourar a cota do Mercado Pago.
export async function POST(req: NextRequest) {
  const limit = rateLimit(`confirm:${clientIp(req)}`, 120, 10 * 60 * 1000);
  if (!limit.allowed) return tooManyRequests(limit);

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
