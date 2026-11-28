import { Suspense } from 'react';
import { Loader2 } from 'lucide-react';
import { OrderPanel } from '@/components/OrderPanel';

// Página do pedido: /pedido/<uuid>  (?pago=1 quando vem do Pix confirmado na tela)
export default function OrderPage({
  params,
  searchParams,
}: {
  params: Promise<{ orderId: string }>;
  searchParams: Promise<{ pago?: string }>;
}) {
  return (
    <main className="min-h-screen flex items-center justify-center p-4 py-12">
      <Suspense fallback={<Loader2 className="w-6 h-6 animate-spin text-[#C9A45C]" />}>
        <OrderContent params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function OrderContent({ params, searchParams }: { params: Promise<{ orderId: string }>; searchParams: Promise<{ pago?: string }> }) {
  const { orderId } = await params;
  const { pago } = await searchParams;
  return <OrderPanel orderId={orderId} justPaid={pago === '1'} />;
}
