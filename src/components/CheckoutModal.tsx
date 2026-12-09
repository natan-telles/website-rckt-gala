'use client';

import React, { useEffect, useState } from 'react';
import { ArrowRight, CreditCard, Loader2, QrCode, Users } from 'lucide-react';
import type { PaymentMethod, PublicProduct } from '@/types/database';
import { formatPrice } from '@/lib/payments/format';
import { ACCESS_LABELS, CARD_MAX_INSTALLMENTS, MAX_AGE, MIN_AGE } from '@/lib/event';
import { savingsCents } from '@/lib/products';
import { normalizeCouponCode } from '@/lib/coupons';
import { readSource } from '@/lib/traffic-source';
import type { CouponValidation } from '@/app/api/coupons/validate/route';
import { PixPayment, PixData } from './PixPayment';
import { RocketTrophyIcon } from './RocketTrophyIcon';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';

interface CheckoutModalProps {
  product: PublicProduct | null;
  /** Cupom vindo do link (?cupom=): o formulário abre com ele preenchido e já conferido */
  initialCoupon?: string | null;
  onClose: () => void;
}

type Step = 'form' | 'pix';

// Estados do cupom: um só valor para não existir combinação impossível (aplicado e com erro ao mesmo tempo)
type CouponState =
  | { status: 'idle' }
  | { status: 'loading' }
  // email = e-mail enviado na conferência (cupom exclusivo do Day depende dele)
  | { status: 'applied'; coupon: CouponValidation; email: string }
  | { status: 'error'; message: string; code?: string };

const COUPON_TIMEOUT_MS = 8000;

// Pede ao servidor o desconto do cupom: a tela só exibe o que volta, nunca calcula. Nunca rejeita (erro vira estado)
// e nunca fica pendente: passou do prazo, vira falha e o pagamento segue liberado sem cupom.
async function fetchCoupon(code: string, productId: string, email: string): Promise<CouponState> {
  try {
    const res = await fetch('/api/coupons/validate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, productId, email }),
      signal: AbortSignal.timeout(COUPON_TIMEOUT_MS),
    });
    const json = await res.json();
    if (!res.ok || !json.success) return { status: 'error', message: json.error || 'Não foi possível validar o cupom.', code: json.code };
    return { status: 'applied', coupon: json.data as CouponValidation, email };
  } catch {
    return { status: 'error', message: 'Não foi possível conferir o cupom agora. Tente de novo ou pague sem ele.' };
  }
}

// Motivo do cupom recusado na hora de cobrar, em minúsculas e sem ponto final, para entrar numa frase
const couponReason = (message: unknown) => {
  const text = typeof message === 'string' && message ? message.replace(/\.$/, '') : 'cupom recusado';
  return text.charAt(0).toLowerCase() + text.slice(1);
};

function formatPhone(raw: string) {
  let value = raw.replace(/\D/g, '');
  if (value.length > 11) value = value.slice(0, 11);
  if (value.length > 6) return `(${value.slice(0, 2)}) ${value.slice(2, 7)}-${value.slice(7)}`;
  if (value.length > 2) return `(${value.slice(0, 2)}) ${value.slice(2)}`;
  if (value.length > 0) return `(${value}`;
  return value;
}

// Checkout em duas etapas: dados do comprador (+ nomes dos convidados) → Pix na tela.
// O formulário é remontado a cada produto (key), então o estado começa limpo.
export function CheckoutModal({ product, initialCoupon = null, onClose }: CheckoutModalProps) {
  return (
    <Dialog open={Boolean(product)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md p-0 gap-0" aria-describedby={undefined}>
        {product && <CheckoutForm key={product.id} product={product} initialCoupon={initialCoupon} />}
      </DialogContent>
    </Dialog>
  );
}

function CheckoutForm({ product, initialCoupon }: { product: PublicProduct; initialCoupon: string | null }) {
  const [step, setStep] = useState<Step>('form');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [age, setAge] = useState('');
  const [instagram, setInstagram] = useState('');
  // Convidados além do comprador (a promoção de 3 pede mais 2 nomes)
  const [guests, setGuests] = useState<string[]>(() => Array.from({ length: Math.max(0, product.quantity - 1) }, () => ''));
  const [source] = useState(readSource);
  const [method, setMethod] = useState<PaymentMethod>('pix');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pix, setPix] = useState<PixData | null>(null);
  const [orderId, setOrderId] = useState<string | null>(null);
  const [simulated, setSimulated] = useState(false);
  const [couponInput, setCouponInput] = useState(initialCoupon ?? '');
  const [couponState, setCouponState] = useState<CouponState>(() => (initialCoupon ? { status: 'loading' } : { status: 'idle' }));
  // Valor que o servidor de fato cobrou (volta no POST): é ele que o cabeçalho mostra depois do Pix
  const [chargedCents, setChargedCents] = useState<number | null>(null);

  // Cupom do link: confere sozinho ao abrir. O estado só muda no .then (nunca síncrono dentro do efeito).
  // Se falhar (ex.: link de Combo/Day, fora do escopo), mostra o motivo, LIMPA o campo e libera o pagamento sem cupom.
  useEffect(() => {
    if (!initialCoupon) return;
    let cancelled = false;
    void fetchCoupon(initialCoupon, product.id, '').then((state) => {
      if (cancelled) return;
      // Cupom exclusivo do Day sem e-mail ainda: não é falha. Mantém o código e pede o e-mail da compra.
      if (state.status === 'error' && state.code === 'coupon_email_required') {
        setCouponState(state);
        return;
      }
      if (state.status === 'error') {
        setCouponInput('');
        setCouponState({ status: 'error', message: `${state.message} Você pode pagar sem o cupom.` });
        return;
      }
      setCouponState(state);
    });
    return () => {
      cancelled = true;
    };
  }, [initialCoupon, product.id]);

  const quantity = product.quantity;
  const isGroup = quantity > 1;

  const savings = savingsCents(product);
  const cardAvailable = product.card_price_cents !== null && product.card_price_cents > 0;
  const useCard = method === 'card' && cardAvailable;
  const baseCents = useCard ? (product.card_price_cents as number) : product.price_cents;
  // Com cupom, o total vem do servidor para a forma de pagamento escolhida
  const applied = couponState.status === 'applied' ? couponState.coupon : null;
  const quote = applied ? (useCard ? applied.card : applied.pix) : null;
  const amountCents = quote ? quote.totalCents : baseCents;
  const discountCents = quote ? quote.discountCents : 0;

  const applyCoupon = () => {
    const code = normalizeCouponCode(couponInput);
    if (!code) return setCouponState({ status: 'error', message: 'Digite o código do cupom.' });
    setCouponInput(code);
    setCouponState({ status: 'loading' });
    void fetchCoupon(code, product.id, email.trim()).then(setCouponState);
  };

  // Cupom aplicado com um e-mail depende dele (cupom do Day): se o e-mail mudar, precisa conferir de novo
  const changeEmail = (value: string) => {
    setEmail(value);
    if (couponState.status === 'applied' && couponState.email && couponState.email !== value.trim()) {
      setCouponState({ status: 'error', message: 'O e-mail mudou: clique em Aplicar de novo para conferir o cupom.' });
    }
  };

  const removeCoupon = () => {
    setCouponInput('');
    setCouponState({ status: 'idle' });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const cleanPhone = phone.replace(/\D/g, '');
    if (name.trim().length < 3) return setError('Informe seu nome completo.');
    if (cleanPhone.length < 10) return setError('Informe um WhatsApp válido com DDD.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return setError('Informe um e-mail válido.');
    const attendeeNames = isGroup ? [name.trim(), ...guests.map((g) => g.trim())] : [name.trim()];
    if (attendeeNames.some((g) => g.length < 3)) return setError('Informe o nome completo de cada convidado (vai para a lista do check-in).');
    if (couponInput.trim() && !applied) {
      // Código digitado e não aplicado: o aviso aparece junto do campo (e o foco vai para lá), com Aplicar e Limpar à mão
      setCouponState({ status: 'error', message: 'Aplique ou remova o cupom: clique em Aplicar para usar o código digitado, ou em Limpar para pagar sem ele.' });
      document.getElementById('coupon-code')?.focus();
      return;
    }

    setLoading(true);
    try {
      const res = await fetch('/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productId: product.id,
          buyerName: name.trim(),
          phone: cleanPhone,
          email: email.trim(),
          attendeeNames,
          age: age ? parseInt(age, 10) : null,
          instagram: instagram.trim() || null,
          source,
          paymentMethod: method,
          couponCode: applied ? applied.code : null,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        // Cupom recusado na hora de cobrar (esgotou, venceu, 429 de tentativas...): tira o cupom, limpa o campo e
        // volta ao preço cheio. Nada é cobrado sem o comprador clicar em pagar de novo, já vendo o valor sem desconto.
        const couponFailed = Boolean(applied) && ((typeof json.code === 'string' && json.code.startsWith('coupon_')) || res.status === 429);
        if (couponFailed) {
          const reason = res.status === 429 ? 'muitas tentativas seguidas' : couponReason(json.error);
          setCouponInput('');
          setCouponState({
            status: 'error',
            message: `Não foi possível usar o cupom: ${reason}. Conferimos o valor sem desconto; clique em pagar de novo para continuar.`,
          });
          return;
        }
        throw new Error(json.error || 'Não foi possível criar o pedido.');
      }

      setOrderId(json.data.orderId);
      setChargedCents(json.data.amountCents);
      setSimulated(Boolean(json.simulated));
      if (json.data.pix) {
        setPix(json.data.pix);
        setStep('pix');
        return;
      }
      if (json.data.checkoutUrl) {
        window.location.href = json.data.checkoutUrl;
        return;
      }
      throw new Error('O gateway não devolveu um Pix. Tente novamente.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha de conexão. Tente novamente.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      {/* Cabeçalho: produto escolhido */}
      <DialogHeader className="px-6 pt-6 pb-5 border-b border-[#C9A45C]/30 gap-0">
        <div className="flex items-center gap-2 mb-3">
          <RocketTrophyIcon className="w-4 h-6" color="#C9A45C" />
          <span className="font-label text-[8px] text-[#C9A45C]">Rocket Gala 26&apos; · Ingressos</span>
        </div>
        <DialogTitle className="pr-8">{product.name}</DialogTitle>
        <DialogDescription className="text-[11px] mt-1">{product.description}</DialogDescription>
        <div className="flex items-end justify-between mt-4">
          <span className="font-label text-[8px] text-[#B8ADA0]">{ACCESS_LABELS[product.access].events}</span>
          <span className="text-right">
            <strong className="block font-display text-2xl text-[#C9A45C] leading-none">{formatPrice(chargedCents ?? amountCents)}</strong>
            {applied && quote ? (
              <span className="block text-[9px] text-[#B8ADA0] mt-1">
                <s>{formatPrice(baseCents)}</s> · cupom {applied.code} −{formatPrice(discountCents)}
                {useCard ? ` · ${formatPrice(applied.pix.totalCents)} no Pix` : ''}
              </span>
            ) : useCard ? (
              <span className="block text-[9px] text-[#B8ADA0] mt-1">
                no cartão em até {CARD_MAX_INSTALLMENTS}x · {formatPrice(product.price_cents)} no Pix
              </span>
            ) : (
              savings && (
                <span className="block text-[9px] text-[#B8ADA0] mt-1">
                  economia de {formatPrice(savings)}
                  {isGroup ? ` · ${formatPrice(Math.round(product.price_cents / quantity))} por pessoa` : ''}
                </span>
              )
            )}
          </span>
        </div>
      </DialogHeader>

      <div className="px-6 py-6">
        {error && <div className="mb-4 p-3 bg-[#3D0A10]/60 border border-[#B3121F]/60 text-[#F3ECE2] text-xs">{error}</div>}

        {step === 'form' && (
          <form onSubmit={handleSubmit} className="space-y-4 text-xs">
            {cardAvailable && (
              <div>
                <Label className="text-[#B8ADA0] mb-1.5">Como você quer pagar</Label>
                <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Forma de pagamento">
                  {(
                    [
                      { id: 'pix', Icon: QrCode, title: 'Pix', price: product.price_cents, discounted: applied?.pix.totalCents, note: 'na hora · mais barato' },
                      { id: 'card', Icon: CreditCard, title: 'Cartão', price: product.card_price_cents as number, discounted: applied?.card?.totalCents, note: `em até ${CARD_MAX_INSTALLMENTS}x` },
                    ] as const
                  ).map((opt) => {
                    const active = method === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        onClick={() => setMethod(opt.id)}
                        className={`p-3 text-left rounded-lg [corner-shape:bevel] border transition-colors cursor-pointer ${active ? 'border-[#C9A45C] bg-[#6B0F1A]/30' : 'border-[#2A1A1C] hover:border-[#C9A45C]/50'}`}
                      >
                        <span className="flex items-center gap-2">
                          <opt.Icon className={`size-4 ${active ? 'text-[#C9A45C]' : 'text-[#7A6F66]'}`} />
                          <span className={`font-display text-sm ${active ? 'text-[#C9A45C]' : ''}`}>{opt.title}</span>
                        </span>
                        <span className="block font-display text-base mt-1.5 leading-none">{formatPrice(opt.discounted ?? opt.price)}</span>
                        {opt.discounted !== undefined && <span className="block text-[9px] text-[#7A6F66] line-through mt-1">{formatPrice(opt.price)}</span>}
                        <span className="block font-label text-[7px] text-[#B8ADA0] mt-1">{opt.note}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div>
              <Label className="text-[#B8ADA0] mb-1.5">Seu nome completo</Label>
              <Input type="text" required value={name} onChange={(e) => setName(e.target.value)} placeholder="Como está no seu documento" autoFocus />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Label className="text-[#B8ADA0] mb-1.5">WhatsApp</Label>
                <Input type="tel" required value={phone} onChange={(e) => setPhone(formatPhone(e.target.value))} placeholder="(12) 99999-9999" />
              </div>
              <div>
                <Label className="text-[#B8ADA0] mb-1.5">E-mail (recebe o ingresso)</Label>
                <Input type="email" required value={email} onChange={(e) => changeEmail(e.target.value)} placeholder="seu@email.com" />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label className="text-[#B8ADA0] mb-1.5">Idade (opcional)</Label>
                <Input type="number" min={MIN_AGE ?? 1} max={MAX_AGE} value={age} onChange={(e) => setAge(e.target.value)} placeholder="Ex: 16" />
              </div>
              <div>
                <Label className="text-[#B8ADA0] mb-1.5">Instagram (opcional)</Label>
                <Input type="text" value={instagram} onChange={(e) => setInstagram(e.target.value)} placeholder="@user" />
              </div>
            </div>

            {isGroup && (
              <div className="gala-frame--thin p-4 bg-[#0E0B0C]/60">
                <div className="flex items-center gap-2 mb-3">
                  <Users className="w-3.5 h-3.5 text-[#C9A45C]" />
                  <span className="font-label text-[8px] text-[#C9A45C]">Quem vai usar os {quantity} ingressos</span>
                </div>
                <p className="text-[10px] text-[#B8ADA0] mb-3 leading-relaxed">
                  Cada ingresso sai no nome de uma pessoa e entra na lista do check-in. O primeiro é o seu.
                </p>
                <div className="space-y-2">
                  <Input type="text" value={name} readOnly placeholder="Convidado 1: você (preencha seu nome acima)" className="opacity-70" />
                  {guests.map((guest, i) => (
                    <Input
                      key={i}
                      type="text"
                      required
                      value={guest}
                      onChange={(e) => setGuests((current) => current.map((g, j) => (j === i ? e.target.value : g)))}
                      placeholder={`Nome completo do convidado ${i + 2}`}
                    />
                  ))}
                </div>
              </div>
            )}

            <div>
              <Label htmlFor="coupon-code" className="text-[#B8ADA0] mb-1.5">Tem um cupom?</Label>
              <div className="flex gap-2">
                <Input
                  id="coupon-code"
                  type="text"
                  value={couponInput}
                  onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                  // Enter no campo aplica o cupom; sem isso enviaria o formulário de pagamento
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter') return;
                    e.preventDefault();
                    if (!applied && couponState.status !== 'loading') applyCoupon();
                  }}
                  disabled={couponState.status === 'loading' || Boolean(applied)}
                  placeholder="Digite o código"
                  autoCapitalize="characters"
                  autoComplete="off"
                  spellCheck={false}
                  aria-invalid={couponState.status === 'error'}
                />
                {applied ? (
                  <Button type="button" variant="outline" size="sm" onClick={removeCoupon} className="shrink-0">
                    Remover
                  </Button>
                ) : (
                  <>
                    {/* Saída sempre visível: com código digitado e não aplicado, dá para limpar e pagar sem cupom */}
                    {couponInput && couponState.status !== 'loading' && (
                      <Button type="button" variant="ghost" size="sm" onClick={removeCoupon} className="shrink-0 border border-[#2A1A1C]">
                        Limpar
                      </Button>
                    )}
                    <Button type="button" variant="outline" size="sm" onClick={applyCoupon} disabled={couponState.status === 'loading' || !couponInput.trim()} className="shrink-0">
                      {couponState.status === 'loading' ? <Loader2 className="size-3.5 animate-spin" /> : 'Aplicar'}
                    </Button>
                  </>
                )}
              </div>
              {couponState.status === 'error' && (
                <p role="alert" className="mt-1.5 pl-2 border-l-2 border-[#B3121F] text-[10px] text-[#F3ECE2]">
                  {couponState.message}
                </p>
              )}
              {applied && (
                <p className="mt-1.5 text-[10px] text-emerald-300">
                  Cupom {applied.code} aplicado: {applied.percentOff}% de desconto.
                </p>
              )}
            </div>

            {applied && quote && (
              <dl className="p-3 bg-[#0E0B0C]/60 border border-[#2A1A1C] text-[11px] space-y-1.5">
                <div className="flex justify-between gap-4">
                  <dt className="text-[#B8ADA0]">Subtotal</dt>
                  <dd className="text-[#7A6F66] line-through">{formatPrice(baseCents)}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-[#B8ADA0]">Cupom {applied.code}</dt>
                  <dd className="text-emerald-300">−{formatPrice(discountCents)}</dd>
                </div>
                <div className="flex justify-between gap-4 pt-1.5 border-t border-[#2A1A1C]">
                  <dt>Total</dt>
                  <dd className="font-display text-sm text-[#C9A45C]">{formatPrice(amountCents)}</dd>
                </div>
              </dl>
            )}

            <div className="pt-2">
              <Button type="submit" size="lg" disabled={loading || couponState.status === 'loading'} className="w-full">
                {loading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>{method === 'card' ? 'Abrindo o pagamento...' : 'Gerando seu Pix...'}</span>
                  </>
                ) : (
                  <>
                    <span>{method === 'card' ? `Pagar ${formatPrice(amountCents)} no cartão` : `Pagar ${formatPrice(amountCents)} via Pix`}</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </Button>
              <p className="font-label text-[8px] text-[#7A6F66] text-center mt-3">
                {method === 'card' ? `Pagamento seguro no Mercado Pago · até ${CARD_MAX_INSTALLMENTS}x · ingresso chega no e-mail` : 'Pix válido por 30 minutos · ingresso chega no e-mail'}
              </p>
            </div>
          </form>
        )}

        {step === 'pix' && pix && (
          <>
            {simulated && (
              <p className="mb-4 text-[10px] text-[#C9A45C] border border-[#C9A45C]/40 p-2.5 leading-relaxed">
                Modo de demonstração: o Supabase ainda não está configurado, então este Pix é fictício.
              </p>
            )}
            <PixPayment
              pix={pix}
              onExpired={() => {
                setPix(null);
                setChargedCents(null);
                setStep('form');
              }}
            />
            {orderId && !simulated && (
              <p className="mt-5 text-[10px] text-[#7A6F66] text-center leading-relaxed">
                Fechou a página sem querer? Volte pelo link{' '}
                <a href={`/pedido/${orderId}`} className="text-[#C9A45C] underline">
                  do seu pedido
                </a>{' '}
                ou use &ldquo;Meus ingressos&rdquo; com seu e-mail.
              </p>
            )}
          </>
        )}
      </div>
    </>
  );
}
