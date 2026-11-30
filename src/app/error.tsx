'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { RocketTrophyIcon } from '@/components/RocketTrophyIcon';
import { BRAND } from '@/lib/event';

// Erro inesperado em qualquer página: mantém a identidade da Gala e oferece tentar de novo
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error('[PÁGINA] Erro inesperado:', error);
  }, [error]);

  return (
    <main className="min-h-screen flex items-center justify-center p-4">
      <div className="gala-frame bg-[#160F10] max-w-sm w-full p-8 text-center shadow-2xl">
        <RocketTrophyIcon className="w-8 h-12 mx-auto mb-4" color="#C9A45C" />
        <span className="font-label text-[8px] text-[#C9A45C] block mb-3">{BRAND.title}</span>
        <h1 className="font-display text-2xl mb-2">Algo saiu do roteiro</h1>
        <p className="text-xs text-[#B8ADA0] leading-loose font-light mb-6">
          Deu um erro inesperado por aqui. Tente de novo em instantes. Se você estava pagando, não se preocupe: o pagamento confirmado chega no seu e-mail de qualquer forma.
        </p>
        <div className="flex flex-col gap-2">
          <button type="button" onClick={reset} className="btn-gold w-full py-3 text-[9px]">
            Tentar de novo
          </button>
          <Link href="/" className="btn-gold-outline inline-block w-full py-3 text-[9px]">
            Voltar ao início
          </Link>
        </div>
        {error.digest && <p className="mt-4 text-[9px] text-[#7A6F66]">Código: {error.digest}</p>}
      </div>
    </main>
  );
}
