'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Loader2, AlertCircle } from 'lucide-react';

type ConfirmStatus = 'confirmed' | 'already_confirmed' | 'duplicate' | 'not_paid' | 'reversed' | 'amount_mismatch' | 'not_found';

const POLL_INTERVAL_MS = 5_000;
const MAX_ATTEMPTS = 12;

// Retorno de checkout hospedado (ex.: InfinitePay): confirma o pagamento e
// leva para a página do pedido, onde ficam os ingressos.
export function PaymentReturn() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const query = searchParams.toString();

  // Cartão recusado ou comprador desistiu no Mercado Pago: volta sem payment_id ou com ?falha=1
  const abandoned = searchParams.get('falha') === '1' || searchParams.get('status') === 'rejected' || searchParams.get('payment_id') === 'null';
  const [status, setStatus] = useState<ConfirmStatus | 'checking' | 'error' | 'abandoned'>(abandoned ? 'abandoned' : 'checking');
  const [orderId, setOrderId] = useState<string | null>(searchParams.get('external_reference'));

  useEffect(() => {
    if (abandoned) return;
    let cancelled = false;
    let attempts = 0;
    let timer: ReturnType<typeof setTimeout>;

    const check = async () => {
      attempts += 1;
      try {
        const res = await fetch('/api/checkout/confirm', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query }),
        });
        const json = await res.json();
        if (cancelled) return;

        if (!res.ok || !json.success) {
          setStatus('error');
          return;
        }

        const result = json.data.status as ConfirmStatus;
        setOrderId(json.data.orderId ?? null);

        if (['confirmed', 'already_confirmed', 'duplicate'].includes(result) && json.data.orderId) {
          router.replace(`/pedido/${json.data.orderId}?pago=1`);
          return;
        }

        // Pix pode levar alguns segundos para compensar: tenta novamente
        if (result === 'not_paid' && attempts < MAX_ATTEMPTS) {
          timer = setTimeout(check, POLL_INTERVAL_MS);
          return;
        }

        setStatus(result);
      } catch {
        if (!cancelled) setStatus('error');
      }
    };

    check();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, router, abandoned]);

  return (
    <div className="bg-[#160F10] text-[#F3ECE2] border border-[#C9A45C]/60 w-full max-w-sm p-6 shadow-2xl text-center">
      <span className="font-label text-[8px] text-[#C9A45C] block mb-4">Rocket Gala 26&apos; · Pagamento</span>

      {status === 'checking' && (
        <>
          <Loader2 className="w-8 h-8 animate-spin text-[#C9A45C] mx-auto mb-4" />
          <h1 className="font-display text-xl mb-2">Confirmando pagamento</h1>
          <p className="text-xs text-[#B8ADA0]">Isso pode levar alguns segundos. Não feche esta página.</p>
        </>
      )}

      {status !== 'checking' && (
        <>
          <AlertCircle className="w-8 h-8 text-[#B3121F] mx-auto mb-3" />
          <h1 className="font-display text-xl mb-2">
            {status === 'not_paid' ? 'Aguardando pagamento' : status === 'abandoned' ? 'Pagamento não concluído' : 'Não foi possível confirmar'}
          </h1>
          <p className="text-xs text-[#B8ADA0] leading-loose font-light">
            {status === 'not_paid'
              ? 'Ainda não recebemos a confirmação do pagamento. Assim que ela chegar, os ingressos vão para o seu e-mail.'
              : status === 'abandoned'
                ? 'O cartão não foi aprovado ou o pagamento foi cancelado. Sua reserva continua valendo por alguns minutos: volte ao site e tente de novo, com outro cartão ou via Pix.'
                : 'Se você já pagou, consulte "Meus ingressos" na página inicial ou fale com a organização.'}
          </p>
          {status === 'abandoned' ? (
            <Link href="/#ingressos" className="btn-carpet inline-block px-6 py-3 mt-5 text-[9px]">
              Tentar novamente
            </Link>
          ) : (
            orderId && (
              <Link href={`/pedido/${orderId}`} className="btn-gold-outline inline-block px-6 py-3 mt-5 text-[9px]">
                Abrir meu pedido
              </Link>
            )
          )}
        </>
      )}

      <Link href="/" className="block font-label text-[8px] text-[#7A6F66] hover:text-[#F3ECE2] mt-6">
        Voltar ao início
      </Link>
    </div>
  );
}
