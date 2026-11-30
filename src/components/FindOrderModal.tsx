'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { Search, Loader2, ArrowRight, CheckCircle2, Clock, Mail } from 'lucide-react';
import type { LookupOrder } from '@/app/api/orders/lookup/route';
import { formatPrice } from '@/lib/payments/format';
import { ACCESS_LABELS } from '@/lib/event';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog';
import { Button } from './ui/button';
import { Input } from './ui/input';

interface FindOrderModalProps {
  isOpen: boolean;
  onClose: () => void;
}

// "Meus ingressos": consulta por e-mail ou WhatsApp e lista os pedidos.
// Pedido pago: os ingressos vão para o e-mail do cadastro (os códigos nunca aparecem aqui).
// Pedido pendente: abre a página do Pix para retomar o pagamento.
export function FindOrderModal({ isOpen, onClose }: FindOrderModalProps) {
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [orders, setOrders] = useState<LookupOrder[] | null>(null);
  const [resending, setResending] = useState(false);
  const [resendMessage, setResendMessage] = useState<string | null>(null);

  // Mesmo campo para WhatsApp e e-mail: só números vira máscara de telefone
  const handleQueryChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value;
    if (/[a-zA-Z@]/.test(value)) {
      const wasPhone = !/[a-zA-Z@]/.test(query) && /\d/.test(query);
      setQuery(wasPhone ? value.replace(/[()\s-]/g, '') : value);
      return;
    }
    let digits = value.replace(/\D/g, '');
    if (digits.length > 11) digits = digits.slice(0, 11);
    if (digits.length > 6) setQuery(`(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`);
    else if (digits.length > 2) setQuery(`(${digits.slice(0, 2)}) ${digits.slice(2)}`);
    else if (digits.length > 0) setQuery(`(${digits}`);
    else setQuery('');
  };

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim()) return;
    setLoading(true);
    setError(null);
    setOrders(null);
    setResendMessage(null);
    try {
      const res = await fetch(`/api/orders/lookup?q=${encodeURIComponent(query.trim())}`);
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || 'Nenhuma compra encontrada.');
      setOrders(json.data as LookupOrder[]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao consultar. Tente novamente.');
    } finally {
      setLoading(false);
    }
  };

  const handleResend = async () => {
    setResending(true);
    setResendMessage(null);
    try {
      const res = await fetch('/api/orders/lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ q: query.trim() }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || 'Não foi possível reenviar.');
      setResendMessage(json.message ?? 'Ingressos enviados.');
    } catch (err) {
      setResendMessage(err instanceof Error ? err.message : 'Não foi possível reenviar.');
    } finally {
      setResending(false);
    }
  };

  const paidOrders = orders?.filter((o) => o.status === 'paid') ?? [];
  const maskedEmail = paidOrders.find((o) => o.maskedEmail)?.maskedEmail ?? null;

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md p-6">
        <DialogHeader className="mb-4">
          <span className="font-label text-[8px] text-[#C9A45C] block">Rocket Gala 26&apos;</span>
          <DialogTitle>Meus ingressos</DialogTitle>
          <DialogDescription className="leading-relaxed">Informe o e-mail ou o WhatsApp usado na compra.</DialogDescription>
        </DialogHeader>

        {error && <div className="mb-4 p-3 bg-[#3D0A10]/60 border border-[#B3121F]/60 text-xs">{error}</div>}

        <form onSubmit={handleSearch} className="space-y-3 text-xs">
          <Input type="text" required value={query} onChange={handleQueryChange} placeholder="seu@email.com ou (12) 99999-9999" autoFocus />
          <Button type="submit" variant="gold" disabled={loading} className="w-full gap-2">
            {loading ? <Loader2 className="animate-spin" /> : <Search />}
            <span>{loading ? 'Buscando...' : 'Consultar'}</span>
          </Button>
        </form>

        {orders && (
          <div className="mt-6 space-y-3">
            {orders.map((order, index) => {
              const card = (
                <>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <span className="font-display text-sm block leading-tight">{order.productName}</span>
                      <span className="font-label text-[8px] text-[#B8ADA0] block mt-1">
                        {ACCESS_LABELS[order.access].events} · {order.quantity} {order.quantity > 1 ? 'ingressos' : 'ingresso'} · {formatPrice(order.amountCents)}
                      </span>
                    </div>
                    {order.canResume && <ArrowRight className="w-4 h-4 text-[#C9A45C] shrink-0 mt-1" />}
                  </div>
                  <div className="mt-3 flex items-center gap-2 text-[10px]">
                    {order.status === 'paid' ? (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#C9A45C]" />
                        <span className="text-[#F3ECE2]">Pago · {order.ticketCount} {order.ticketCount === 1 ? 'ingresso válido' : 'ingressos válidos'}</span>
                      </>
                    ) : (
                      <>
                        <Clock className="w-3.5 h-3.5 text-[#B3121F]" />
                        <span className="text-[#B8ADA0]">Aguardando pagamento · toque para pagar</span>
                      </>
                    )}
                  </div>
                </>
              );

              return order.canResume && order.orderId ? (
                <Link
                  key={order.orderId}
                  href={`/pedido/${order.orderId}`}
                  className="block gala-frame--thin bg-[#0E0B0C] p-4 transition-all hover:-translate-y-0.5 hover:bg-[#1A1113]"
                >
                  {card}
                </Link>
              ) : (
                <div key={`${order.createdAt}-${index}`} className="gala-frame--thin bg-[#0E0B0C] p-4">
                  {card}
                </div>
              );
            })}

            {paidOrders.length > 0 && (
              <div className="pt-3 border-t border-[#2A1A1C] space-y-2">
                <p className="text-[10px] text-[#B8ADA0] leading-relaxed">
                  Por segurança, os QR Codes só vão para o e-mail do cadastro{maskedEmail ? ` (${maskedEmail})` : ''}.
                  {!maskedEmail && ' Este pedido não tem e-mail: fale com a organização.'}
                </p>
                {maskedEmail && (
                  <Button type="button" variant="outline" size="sm" disabled={resending} onClick={() => void handleResend()} className="w-full gap-2">
                    {resending ? <Loader2 className="animate-spin" /> : <Mail />}
                    <span>{resending ? 'Enviando...' : 'Reenviar ingressos por e-mail'}</span>
                  </Button>
                )}
                {resendMessage && <p className="text-[10px] text-[#C9A45C]">{resendMessage}</p>}
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
