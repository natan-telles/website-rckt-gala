'use client';

import React, { useSyncExternalStore } from 'react';
import { Check, Copy, Ticket } from 'lucide-react';
import { COUPON } from '@/lib/event';
import { useCopy } from '@/lib/use-copy';
import { readCouponParam } from '@/lib/traffic-source';
import { Button } from './ui/button';

const subscribeNoop = () => () => {};

/** Cupom da URL (?cupom=). null no servidor e sem parâmetro; a URL não muda durante a visita, então não há o que assinar. */
export function useCouponParam() {
  return useSyncExternalStore(subscribeNoop, readCouponParam, () => null);
}

// Faixa mostrada quando a URL traz ?cupom=CODIGO. O desconto em si é conferido (e aplicado)
// no checkout, que abre com o campo já preenchido; aqui o visitante só vê e copia o código.
export function CouponBanner({ code }: { code: string }) {
  const { copied, copy } = useCopy();

  return (
    <div role="status" className="gala-frame--thin bg-[#160F10]/90 backdrop-blur-sm max-w-2xl mx-auto mb-10 p-4 flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-5">
      <Ticket className="hidden sm:block size-6 text-[#C9A45C] shrink-0" aria-hidden />
      <div className="flex-1 min-w-0">
        <span className="font-label text-[8px] text-[#C9A45C] block">{COUPON.bannerTitle(code)}</span>
        <strong className="font-display text-xl tracking-[0.2em] text-[#F3ECE2] block mt-1 break-all">{code}</strong>
        <span className="block text-[10px] text-[#B8ADA0] mt-1 leading-relaxed">{COUPON.bannerHint} {COUPON.bannerDayHint}</span>
      </div>
      <Button variant="outline" size="sm" onClick={() => void copy(code)} className="gap-1.5 shrink-0">
        {copied === code ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
        {copied === code ? 'Copiado' : 'Copiar'}
      </Button>
    </div>
  );
}
