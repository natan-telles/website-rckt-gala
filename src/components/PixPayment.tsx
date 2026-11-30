'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import QRCode from 'qrcode';
import { Loader2, Copy, Check } from 'lucide-react';

export interface PixData {
  orderId: string;
  code: string;
  paymentId: string | null;
  expiresAt: string;
}

// O servidor só consulta o gateway a cada 30 s por pedido; entre uma e outra o polling
// resolve no banco (webhook pode ter chegado). Aba oculta não consulta.
const POLL_INTERVAL_MS = 6_000;

function formatRemaining(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

// Pix exibido no próprio site: QR + copia-e-cola, com acompanhamento automático do pagamento.
// Quando o pagamento confirma, leva para a página do pedido (com os ingressos).
export function PixPayment({ pix, onExpired }: { pix: PixData; onExpired: () => void }) {
  const router = useRouter();
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [copied, setCopied] = useState(false);
  const [remainingMs, setRemainingMs] = useState(() => new Date(pix.expiresAt).getTime() - Date.now());

  const returnQuery = new URLSearchParams({ order_nsu: pix.orderId, payment_id: pix.paymentId ?? '' }).toString();
  const expired = remainingMs <= 0;

  useEffect(() => {
    QRCode.toDataURL(pix.code, { width: 240, margin: 1, color: { dark: '#0E0B0C', light: '#FFFFFF' } })
      .then(setQrDataUrl)
      .catch((err) => console.error('Erro ao gerar QR Code:', err));
  }, [pix.code]);

  useEffect(() => {
    const timer = setInterval(() => setRemainingMs(new Date(pix.expiresAt).getTime() - Date.now()), 1000);
    return () => clearInterval(timer);
  }, [pix.expiresAt]);

  // Consulta o pagamento até confirmar; o webhook cobre quem fechar a página
  useEffect(() => {
    if (expired || !pix.paymentId) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;

    const check = async () => {
      if (document.visibilityState === 'hidden') {
        // Volta a consultar quando a pessoa retornar do app do banco
        if (!cancelled) timer = setTimeout(check, POLL_INTERVAL_MS);
        return;
      }
      try {
        const res = await fetch('/api/checkout/confirm', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query: returnQuery }),
        });
        const json = await res.json();
        const status = json?.data?.status;

        if (!cancelled && ['confirmed', 'already_confirmed', 'duplicate'].includes(status)) {
          router.push(`/pedido/${pix.orderId}?pago=1`);
          return;
        }
      } catch {
        // Falha de rede pontual: tenta de novo no próximo ciclo
      }
      if (!cancelled) timer = setTimeout(check, POLL_INTERVAL_MS);
    };

    // Ao voltar para a aba (depois de pagar no app do banco), consulta na hora
    const onVisible = () => {
      if (document.visibilityState === 'visible' && !cancelled) {
        clearTimeout(timer);
        void check();
      }
    };
    document.addEventListener('visibilitychange', onVisible);

    timer = setTimeout(check, POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [expired, pix.paymentId, pix.orderId, returnQuery, router]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(pix.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Navegadores sem permissão de clipboard: o código continua visível para copiar manualmente
    }
  };

  if (expired) {
    return (
      <div className="text-center text-xs space-y-4">
        <p className="text-[#B8ADA0] leading-relaxed">
          Este Pix expirou e a reserva foi liberada. Gere um novo Pix para garantir seu lugar.
        </p>
        <button onClick={onExpired} className="btn-gold w-full py-3.5 text-[10px]">
          Gerar novo Pix
        </button>
      </div>
    );
  }

  return (
    <div className="text-center text-xs">
      <p className="font-label text-[9px] text-[#B8ADA0] mb-3">Escaneie no app do seu banco</p>

      {qrDataUrl ? (
        <div className="inline-block p-2.5 bg-white border border-[#C9A45C] mb-4">
          {/* eslint-disable-next-line @next/next/no-img-element -- data URL gerada localmente */}
          <img src={qrDataUrl} alt="QR Code Pix" className="w-48 h-48" />
        </div>
      ) : (
        <Loader2 className="w-6 h-6 animate-spin text-[#C9A45C] mx-auto mb-4" />
      )}

      <p className="font-label text-[9px] text-[#B8ADA0] mb-2">Ou use o Pix copia e cola</p>
      <div className="p-2.5 bg-[#0E0B0C] border border-[#2A1A1C] text-[10px] break-all text-left mb-2 max-h-20 overflow-y-auto select-all text-[#B8ADA0]">
        {pix.code}
      </div>
      <button onClick={handleCopy} className="btn-gold-outline w-full py-3 text-[10px] flex items-center justify-center gap-2 mb-4">
        {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
        {copied ? 'Código copiado' : 'Copiar código Pix'}
      </button>

      <div className="flex items-center justify-center gap-2 font-label text-[9px] text-[#B8ADA0]">
        <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C9A45C]" />
        <span>Aguardando pagamento · expira em {formatRemaining(remainingMs)}</span>
      </div>
    </div>
  );
}
