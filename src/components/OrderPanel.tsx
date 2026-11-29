'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Loader2, ArrowRight, AlertCircle, CheckCircle2, Clock, Printer } from 'lucide-react';
import type { OrderSummary } from '@/app/api/checkout/route';
import { formatPrice } from '@/lib/payments/format';
import { ACCESS_LABELS, ticketBranding } from '@/lib/event';
import { PixPayment, PixData } from './PixPayment';
import { TicketsList } from './TicketsList';
import { RocketTrophyIcon } from './RocketTrophyIcon';

// Página do pedido: Pix pendente (retomar pagamento) ou ingressos emitidos
export function OrderPanel({ orderId, justPaid = false }: { orderId: string; justPaid?: boolean }) {
  const [summary, setSummary] = useState<OrderSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pix, setPix] = useState<PixData | null>(null);

  useEffect(() => {
    let cancelled = false;
    let attempts = 0;
    let timer: ReturnType<typeof setTimeout>;

    const load = async () => {
      attempts += 1;
      try {
        const res = await fetch(`/api/checkout?order=${encodeURIComponent(orderId)}`, { cache: 'no-store' });
        const json = await res.json();
        if (cancelled) return;
        if (!res.ok || !json.success) throw new Error(json.error || 'Erro ao carregar o pedido.');
        const data = json.data as OrderSummary;
        setSummary(data);
        setPix(data.pix);
        // Chegou do Pix "pago" mas o webhook ainda não gravou: tenta de novo por alguns segundos
        if (justPaid && data.status === 'pending' && attempts < 10) timer = setTimeout(load, 3000);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Erro ao carregar o pedido.');
      }
    };

    void load();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [orderId, justPaid]);

  if (!summary && !error) {
    return <Loader2 className="w-6 h-6 animate-spin text-[#C9A45C]" />;
  }

  const isPaid = summary?.status === 'paid' || summary?.status === 'duplicate';
  const brand = ticketBranding(summary?.access ?? 'gala');

  return (
    <div className="w-full max-w-4xl">
      <div className="flex items-center justify-center gap-3 mb-8">
        <RocketTrophyIcon className="w-5 h-8" color="#C9A45C" />
        <span className="font-label text-[9px] text-[#C9A45C]">{brand.title} · Pedido</span>
      </div>

      {error && (
        <div className="max-w-md mx-auto p-4 bg-[#3D0A10]/60 border border-[#B3121F]/60 text-xs flex gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {summary && isPaid && (
        <>
          <div className="text-center mb-10">
            <CheckCircle2 className="w-8 h-8 text-[#C9A45C] mx-auto mb-4" />
            <h1 className="font-display text-2xl sm:text-3xl">{summary.tickets.length > 1 ? 'Ingressos confirmados' : 'Ingresso confirmado'}</h1>
            <p className="font-script text-3xl text-[#C9A45C] mt-3">{brand.closing}.</p>
            <p className="text-xs text-[#B8ADA0] mt-5 leading-loose max-w-md mx-auto font-light">
              {summary.buyerEmail ? `Enviamos tudo para ${summary.buyerEmail}. ` : ''}
              Salve o QR Code (ou o PDF do e-mail) e apresente na portaria. {summary.tickets.length > 1 ? 'Encaminhe o ingresso de cada convidado.' : ''}
            </p>
            {summary.status === 'duplicate' && (
              <p className="text-[10px] text-[#C9A45C] mt-3">Identificamos um pagamento em duplicidade neste pedido. A organização vai entrar em contato para o estorno.</p>
            )}
          </div>
          <TicketsList tickets={summary.tickets} />
          <div className="no-print flex flex-col sm:flex-row items-center justify-center gap-3 mt-10">
            <button onClick={() => window.print()} className="btn-gold-outline px-6 py-3 text-[9px] flex items-center gap-2">
              <Printer className="w-3.5 h-3.5" />
              <span>Salvar / imprimir</span>
            </button>
            {summary.receiptUrl && (
              <a href={summary.receiptUrl} target="_blank" rel="noreferrer" className="font-label text-[9px] text-[#B8ADA0] hover:text-[#C9A45C] underline">
                Ver comprovante
              </a>
            )}
          </div>
        </>
      )}

      {summary && summary.status === 'pending' && (
        <div className="max-w-md mx-auto bg-[#160F10] border border-[#C9A45C]/60 p-6">
          <div className="flex items-center gap-2 mb-1">
            <Clock className="w-3.5 h-3.5 text-[#B3121F]" />
            <span className="font-label text-[8px] text-[#B8ADA0]">Aguardando pagamento</span>
          </div>
          <h1 className="font-display text-xl mb-4">Olá, {summary.buyerName.split(' ')[0]}</h1>

          <div className="p-4 bg-[#0E0B0C] border border-[#2A1A1C] mb-5 text-xs space-y-2">
            <div className="flex justify-between gap-4">
              <span className="font-label text-[8px] text-[#B8ADA0] self-center">Ingresso</span>
              <span className="text-right">{summary.productName}</span>
            </div>
            <div className="flex justify-between gap-4">
              <span className="font-label text-[8px] text-[#B8ADA0] self-center">Acesso</span>
              <span className="text-right">{ACCESS_LABELS[summary.access].events}</span>
            </div>
            {summary.attendeeNames.length > 1 && (
              <div className="flex justify-between gap-4">
                <span className="font-label text-[8px] text-[#B8ADA0] self-center">Convidados</span>
                <span className="text-right text-[11px]">{summary.attendeeNames.join(' · ')}</span>
              </div>
            )}
            <div className="flex justify-between gap-4 pt-2 border-t border-[#2A1A1C]">
              <span className="font-label text-[8px] text-[#B8ADA0] self-center">Total</span>
              <span className="font-display text-xl text-[#C9A45C]">{formatPrice(summary.amountCents)}</span>
            </div>
          </div>

          {pix ? (
            <PixPayment
              pix={pix}
              onExpired={() => {
                setPix(null);
                setSummary((current) => current && { ...current, status: 'expired', pix: null });
              }}
            />
          ) : summary.checkoutUrl ? (
            <a href={summary.checkoutUrl} className="btn-carpet w-full py-4 text-[11px] flex items-center justify-center gap-3">
              <span>Pagar via Pix</span>
              <ArrowRight className="w-4 h-4" />
            </a>
          ) : (
            <p className="text-xs text-[#B8ADA0] leading-relaxed">
              {justPaid ? 'Confirmando seu pagamento... isso pode levar alguns segundos.' : 'O Pix deste pedido não está disponível. Faça uma nova compra na página inicial.'}
            </p>
          )}
        </div>
      )}

      {summary && (summary.status === 'expired' || summary.status === 'cancelled') && (
        <div className="max-w-md mx-auto bg-[#160F10] border border-[#C9A45C]/40 p-6 text-center">
          <AlertCircle className="w-7 h-7 text-[#B3121F] mx-auto mb-3" />
          <h1 className="font-display text-xl mb-2">{summary.status === 'expired' ? 'Pix expirado' : 'Pedido cancelado'}</h1>
          <p className="text-xs text-[#B8ADA0] leading-loose font-light">
            {summary.status === 'expired'
              ? 'O prazo de 30 minutos passou e a reserva foi liberada. É só fazer uma nova compra: leva um minuto.'
              : 'Este pedido foi cancelado. Se você já pagou, fale com a organização.'}
          </p>
          <Link href="/#ingressos" className="btn-carpet inline-flex items-center gap-2 px-8 py-3.5 mt-6 text-[10px]">
            <span>Comprar ingresso</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      )}

      <Link href="/" className="no-print block text-center font-label text-[8px] text-[#7A6F66] hover:text-[#F3ECE2] mt-10">
        Voltar ao início
      </Link>
    </div>
  );
}
