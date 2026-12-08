'use client';

import React, { useEffect, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowRight, AtSign, Lock, QrCode, Sparkles } from 'lucide-react';
import { Navbar } from '@/components/Navbar';
import { HeroCurtain } from '@/components/HeroCurtain';
import { MysterySection } from '@/components/MysterySection';
import { EntryGate, useGateSeen } from '@/components/EntryGate';
import { CouponBanner, useCouponParam } from '@/components/CouponBanner';
import { Reveal } from '@/components/Reveal';
import { RocketTrophyIcon } from '@/components/RocketTrophyIcon';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CheckoutModal } from '@/components/CheckoutModal';
import { FindOrderModal } from '@/components/FindOrderModal';
import { ShareSiteQrModal } from '@/components/ShareSiteQrModal';
import { FALLBACK_PRODUCTS, savingsCents } from '@/lib/products';
import { formatPrice } from '@/lib/payments/format';
import { ACCESS_LABELS, BRAND, DAY, GALA, CARD_MAX_INSTALLMENTS } from '@/lib/event';
import type { PublicProduct } from '@/types/database';
import type { ProductsResponse } from '@/app/api/products/route';

import fotoEvento from '../../public/img/gala/gala-trofeu.jpg';
import fotoDressCode from '../../public/img/gala/gala-dresscode.jpg';
import fotoCortinas from '../../public/img/gala/gala-cortinas.jpg';

// ==============================================================================
// Textos do briefing (uma frase escolhida para cada parte do site)
// ==============================================================================
const COPY = {
  heroTagline: 'A night to remember.',
  heroSub: 'Uma noite de gala. Um troféu desaparecido. Você é o convidado.',
  about: 'Pela primeira vez na Lagoinha SJC: uma noite de gala com jantar, premiação, música, pista de dança e um mistério para resolver.',
  aboutShort: 'Tapete vermelho, troféus, jantar e um caso misterioso. Só falta você.',
  mystery: ['O Troféu Rocket foi roubado. Quem foi? E onde ele está?', 'Nada é aleatório. Cada detalhe é uma pista.', 'Junte as pistas, reúna sua equipe e descubra o culpado.'],
  tickets: 'Garanta seu lugar no tapete vermelho.',
  ticketsSub: 'Sua cadeira na plateia está reservada. Falta o ingresso.',
  dress: 'Venha vestido para o tapete vermelho.',
  dressSub: 'Esta é a sua noite de estrela. Capriche no look.',
  closing: ['18 de dezembro. As cortinas se abrem às 19h30.', 'Nos vemos no tapete vermelho.'],
};

const FAQ: Array<{ q: string; a: React.ReactNode }> = [
  {
    q: 'Como recebo meu ingresso?',
    a: 'Assim que o Pix for confirmado, os ingressos chegam no seu e-mail com QR Code e PDF. Você também pode consultá-los a qualquer momento em "Meus ingressos", usando o e-mail ou o WhatsApp da compra.',
  },
  {
    q: 'Como funciona a promoção de 3 ingressos?',
    a: 'Você paga R$ 225,00 (R$ 75,00 por pessoa) e informa o nome dos 3 convidados na hora da compra. Cada um recebe um ingresso próprio, no seu nome, para a lista do check-in.',
  },
  {
    q: 'O combo vale para os dois eventos?',
    a: `Sim. O Combo dá acesso ao Rocket Day (${DAY.dateShort}) e à Rocket Gala (${GALA.dateShort}) com um único ingresso: o mesmo QR Code é lido nas duas portarias.`,
  },
  {
    q: 'Quais as formas de pagamento?',
    a: `Pix (direto no site, QR Code válido por 30 minutos) ou cartão de crédito em até ${CARD_MAX_INSTALLMENTS}x pelo Mercado Pago. O Pix tem o preço de tabela; no cartão o valor é um pouco maior, porque inclui a taxa da operadora.`,
  },
  {
    q: 'Posso trocar ou cancelar meu ingresso?',
    a: `Política de troca e cancelamento a confirmar com a organização. Fale com a gente no Instagram ${BRAND.instagram}.`,
  },
  {
    q: 'Tem idade mínima?',
    a: `A confirmar. Se tiver dúvida, chame no ${BRAND.instagram} antes de comprar.`,
  },
];

const INFO_ROWS: Array<{ label: string; gala: string; day: string }> = [
  { label: 'Data', gala: `${GALA.weekday} · ${GALA.dateLabel}`, day: `${DAY.weekday} · ${DAY.dateLabel}` },
  { label: 'Horário', gala: GALA.timeLabel, day: DAY.timeLabel },
  { label: 'Local', gala: `${GALA.venue} · ${GALA.address}`, day: `${DAY.venue} · ${DAY.address}` },
  { label: 'Alimentação', gala: GALA.includes, day: DAY.includes },
  { label: 'Dress code', gala: 'Gala (traje de tapete vermelho)', day: 'Livre · roupa confortável para jogar' },
  { label: 'Atrações', gala: GALA.attractions, day: DAY.attractions },
];

// Capítulos numerados (/01, /02…) com linha fina dourada, como num roteiro
function SectionKicker({ index, children, align = 'left' }: { index: string; children: React.ReactNode; align?: 'left' | 'center' }) {
  return (
    <div className={`flex items-center gap-4 mb-5 ${align === 'center' ? 'justify-center' : ''}`}>
      <span className="font-display text-xs text-[#C9A45C]/80 tracking-[0.2em]">/{index}</span>
      <span className="h-px w-10 bg-[#C9A45C]/70" />
      <span className="font-label text-[9px] text-[#C9A45C]">{children}</span>
      {align === 'center' && <span className="h-px w-10 bg-[#C9A45C]/70" />}
    </div>
  );
}

function GoldDivider() {
  return (
    <div className="max-w-6xl mx-auto px-4">
      <div className="gold-line" />
    </div>
  );
}

// Rola até a seção de ingressos (sem estado do componente: fica fora dele para os efeitos usarem)
const scrollToTickets = () => document.getElementById('ingressos')?.scrollIntoView({ behavior: 'smooth', block: 'start' });

export default function Home() {
  const [products, setProducts] = useState<PublicProduct[]>(FALLBACK_PRODUCTS);
  const [checkoutProduct, setCheckoutProduct] = useState<PublicProduct | null>(null);
  const [isFindOpen, setIsFindOpen] = useState(false);
  const [isShareOpen, setIsShareOpen] = useState(false);
  const gateSeen = useGateSeen();
  const couponCode = useCouponParam();

  useEffect(() => {
    let cancelled = false;
    fetch('/api/products')
      .then((res) => res.json() as Promise<ProductsResponse>)
      .then((json) => {
        if (!cancelled && json.success && json.data?.length) setProducts(json.data);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // Link com cupom (#ingressos): o hero fixa a seção no scroll, então o âncora nativo pode cair fora do
  // lugar. Rola até os ingressos depois que o convite fecha e o layout assenta.
  useEffect(() => {
    if (!couponCode || !gateSeen) return;
    const timer = setTimeout(scrollToTickets, 500);
    return () => clearTimeout(timer);
  }, [couponCode, gateSeen]);

  return (
    <div id="topo" className="min-h-screen bg-[#0E0B0C] text-[#F3ECE2] flex flex-col relative overflow-x-hidden">
      <Navbar onOpenMyTickets={() => setIsFindOpen(true)} onBuy={scrollToTickets} />

      <main className="flex-1 w-full">
        {/* ============ HERO: CORTINA QUE SE ABRE NO SCROLL ============ */}
        <HeroCurtain onBuy={scrollToTickets} onFind={() => setIsFindOpen(true)} ready={gateSeen} />

        {/* ============ SOBRE O EVENTO ============ */}
        <section className="max-w-6xl mx-auto px-4 py-24 md:py-32">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-12 md:gap-16 items-center">
            <Reveal className="md:col-span-5">
              <div className="photo-bw relative aspect-[2/3] border border-[#C9A45C]/40 overflow-hidden">
                <Image src={fotoEvento} alt="Duas mãos disputando um troféu dourado diante de uma cortina vermelha" fill placeholder="blur" quality={90} sizes="(min-width: 1280px) 520px, (min-width: 768px) 42vw, 100vw" className="object-cover" />
              </div>
            </Reveal>
            <Reveal className="md:col-span-7" delay={120}>
              <SectionKicker index="01">O evento</SectionKicker>
              <h2 className="font-display text-3xl sm:text-4xl md:text-5xl leading-[1.05] text-[#F3ECE2]">
                Tapete vermelho, troféus,
                <br />
                jantar e um <span className="text-[#C9A45C]">caso misterioso.</span>
              </h2>
              <p className="font-script text-3xl text-[#C9A45C] mt-5">Só falta você.</p>
              <p className="text-sm text-[#B8ADA0] leading-loose mt-8 max-w-lg font-light">{COPY.about}</p>
              <div className="gold-line-solid w-24 mt-8" />
              <div className="mt-8 grid grid-cols-2 sm:grid-cols-4 gap-6">
                {[
                  ['Jantar', 'incluso'],
                  ['Premiação', 'com troféus'],
                  ['Louvor', 'e pista'],
                  ['Mistério', 'para resolver'],
                ].map(([title, sub]) => (
                  <div key={title}>
                    <span className="font-display text-base text-[#F3ECE2] block">{title}</span>
                    <span className="font-label text-[8px] text-[#7A6F66] block mt-1">{sub}</span>
                  </div>
                ))}
              </div>
            </Reveal>
          </div>
        </section>

        <GoldDivider />

        {/* ============ O MISTÉRIO (foco/desfoque no scroll) ============ */}
        <MysterySection kicker={<SectionKicker index="02" align="center">O mistério</SectionKicker>} />

        <GoldDivider />

        {/* ============ INGRESSOS: TAPETE VERMELHO ============ */}
        <section id="ingressos" className="relative overflow-hidden scroll-mt-16 py-24 md:py-32">
          {/* Tapete vermelho em perspectiva + pedestais dourados */}
          <div className="absolute inset-x-0 bottom-0 top-40 red-carpet opacity-70 pointer-events-none" />
          <div className="absolute inset-x-0 bottom-0 h-40 bg-gradient-to-t from-[#0E0B0C] to-transparent pointer-events-none" />
          <div className="hidden lg:block absolute left-[12%] bottom-24 w-px h-40 bg-gradient-to-t from-[#C9A45C] to-transparent" />
          <div className="hidden lg:block absolute right-[12%] bottom-24 w-px h-40 bg-gradient-to-t from-[#C9A45C] to-transparent" />

          <div className="relative max-w-6xl mx-auto px-4">
            <Reveal className="text-center max-w-2xl mx-auto mb-14">
              <SectionKicker index="03" align="center">Ingressos</SectionKicker>
              <h2 className="font-display text-3xl sm:text-4xl md:text-5xl leading-[1.05]">{COPY.tickets}</h2>
              <p className="text-sm text-[#B8ADA0] leading-loose mt-6 font-light">{COPY.ticketsSub}</p>
            </Reveal>

            {couponCode && <CouponBanner code={couponCode} />}

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-5">
              {products.map((product, i) => {
                const savings = savingsCents(product);
                const highlighted = Boolean(product.badge);
                return (
                  <Reveal key={product.id} delay={i * 100} className="h-full">
                    <article className={`ticket-card relative h-full flex flex-col backdrop-blur-sm p-6 pt-7 ${highlighted ? 'ticket-card--highlight' : ''}`}>
                      {product.badge && (
                        <Badge variant="gold" className="gold-pulse absolute -top-3 left-1/2 -translate-x-1/2 px-3.5 py-1.5 shadow-[0_6px_20px_rgba(201,164,92,0.35)]">
                          <span aria-hidden>◆</span>
                          {product.badge}
                          <span aria-hidden>◆</span>
                        </Badge>
                      )}

                      <span className="font-label text-[8px] text-[#C9A45C] mt-1">{ACCESS_LABELS[product.access].events}</span>
                      <h3 className="font-display text-xl leading-tight mt-3 min-h-[2.5em]">{product.name}</h3>
                      <p className="text-[11px] text-[#B8ADA0] leading-relaxed mt-3 font-light">{product.description}</p>

                      <div className="ticket-perf my-6" />

                      <div className="mt-auto">
                        {savings && product.compare_price_cents && (
                          <span className="block text-[10px] text-[#7A6F66] line-through">{formatPrice(product.compare_price_cents)}</span>
                        )}
                        <span className="font-display text-3xl text-[#F3ECE2] block leading-none mt-1">
                          {formatPrice(product.price_cents)} <span className="font-label text-[8px] text-[#C9A45C] align-middle">no Pix</span>
                        </span>
                        <span className="block text-[10px] text-[#B8ADA0] mt-2 min-h-[1.5em]">
                          {product.quantity > 1
                            ? `${formatPrice(Math.round(product.price_cents / product.quantity))} por pessoa · economia de ${formatPrice(savings ?? 0)}`
                            : savings
                              ? `Economia de ${formatPrice(savings)}`
                              : ' '}
                        </span>
                        {product.card_price_cents && (
                          <span className="block text-[10px] text-[#7A6F66] mt-1">ou {formatPrice(product.card_price_cents)} no cartão em até {CARD_MAX_INSTALLMENTS}x</span>
                        )}

                        <Button
                          onClick={() => setCheckoutProduct(product)}
                          disabled={!product.available}
                          variant={highlighted ? 'carpet' : 'outline'}
                          className="w-full mt-5 gap-2"
                        >
                          <span>{product.available ? 'Comprar ingresso' : 'Esgotado'}</span>
                          {product.available && <ArrowRight className="size-3.5" />}
                        </Button>
                      </div>
                    </article>
                  </Reveal>
                );
              })}
            </div>

            <Reveal className="text-center mt-10">
              <p className="font-label text-[8px] text-[#7A6F66]">Pix ou cartão em até {CARD_MAX_INSTALLMENTS}x · ingressos no e-mail na hora · consulte em &ldquo;Meus ingressos&rdquo;</p>
            </Reveal>
          </div>
        </section>

        {/* ============ DRESS CODE ============ */}
        <section className="max-w-6xl mx-auto px-4 py-24 md:py-32">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-12 md:gap-16 items-center">
            <Reveal className="md:col-span-7 order-2 md:order-1">
              <SectionKicker index="04">Dress code</SectionKicker>
              <p className="font-script text-4xl sm:text-5xl text-[#C9A45C]">Dress code:</p>
              <h2 className="font-display text-6xl sm:text-7xl md:text-8xl leading-none mt-2 text-[#F3ECE2]">Gala</h2>
              <p className="text-sm text-[#B8ADA0] leading-loose mt-8 max-w-md font-light">{COPY.dress}</p>
              <p className="font-script text-2xl text-[#F3ECE2] mt-4">{COPY.dressSub}</p>
            </Reveal>
            <Reveal className="md:col-span-5 order-1 md:order-2" delay={120}>
              <div className="photo-bw relative aspect-[3/4] md:aspect-[2/3] border border-[#C9A45C]/40 overflow-hidden">
                <Image src={fotoDressCode} alt="Convidados em trajes de gala descendo uma escada de tapete vermelho" fill placeholder="blur" quality={90} sizes="(min-width: 1280px) 520px, (min-width: 768px) 42vw, 100vw" className="object-cover" />
              </div>
            </Reveal>
          </div>
        </section>

        <GoldDivider />

        {/* ============ INFORMAÇÕES: GALA × DAY ============ */}
        <section className="max-w-6xl mx-auto px-4 py-24 md:py-32">
          <Reveal className="text-center mb-14">
            <SectionKicker index="05" align="center">Duas datas</SectionKicker>
            <h2 className="font-display text-3xl sm:text-4xl md:text-5xl leading-[1.05]">Rocket Day & Rocket Gala</h2>
          </Reveal>

          <Reveal>
            <div className="gala-frame--thin overflow-hidden bg-[#140F10]/80">
              <div className="grid grid-cols-[6rem_1fr_1fr] md:grid-cols-[1fr_2fr_2fr] bg-[#6B0F1A]/40 border-b border-[#C9A45C]/40">
                <div className="p-4 md:p-5" />
                <div className="p-4 md:p-5 border-l border-[#C9A45C]/30">
                  <span className="font-display text-base md:text-xl text-[#C9A45C] block">Rocket Gala</span>
                  <span className="font-label text-[8px] text-[#B8ADA0] block mt-1">{GALA.dateShort}</span>
                </div>
                <div className="p-4 md:p-5 border-l border-[#C9A45C]/30">
                  <span className="font-display text-base md:text-xl text-[#F3ECE2] block">Rocket Day</span>
                  <span className="font-label text-[8px] text-[#B8ADA0] block mt-1">{DAY.dateShort}</span>
                </div>
              </div>
              {INFO_ROWS.map((row, i) => (
                <div key={row.label} className={`grid grid-cols-[6rem_1fr_1fr] md:grid-cols-[1fr_2fr_2fr] text-[11px] md:text-xs ${i < INFO_ROWS.length - 1 ? 'border-b border-[#2A1A1C]' : ''}`}>
                  <div className="p-3 md:p-5 font-label text-[7px] md:text-[8px] text-[#C9A45C] self-center break-words">{row.label}</div>
                  <div className="p-3 md:p-5 border-l border-[#2A1A1C] text-[#F3ECE2] leading-relaxed font-light">{row.gala}</div>
                  <div className="p-3 md:p-5 border-l border-[#2A1A1C] text-[#B8ADA0] leading-relaxed font-light">{row.day}</div>
                </div>
              ))}
            </div>
            <p className="font-label text-[8px] text-[#7A6F66] mt-4 text-center">Itens &ldquo;a confirmar&rdquo; serão atualizados aqui e no Instagram {BRAND.instagram}.</p>
          </Reveal>
        </section>

        {/* ============ CLIMA: FOTO GRANDE ============ */}
        <section className="relative overflow-hidden border-y border-[#C9A45C]/30">
          <div className="photo-bw absolute inset-0">
            <Image src={fotoCortinas} alt="Cortinas vermelhas e pedestais dourados de um tapete vermelho" fill placeholder="blur" quality={85} sizes="100vw" className="object-cover opacity-55" />
          </div>
          <div className="absolute inset-0 bg-gradient-to-b from-[#0E0B0C] via-[#0E0B0C]/30 to-[#0E0B0C]" />
          <Reveal className="relative max-w-3xl mx-auto px-4 py-32 md:py-44 text-center">
            <Sparkles className="w-5 h-5 text-[#C9A45C] mx-auto mb-6" />
            <p className="font-script text-4xl sm:text-5xl md:text-6xl text-[#F3ECE2]">As cortinas vão se abrir.</p>
            <p className="font-label text-[9px] text-[#C9A45C] mt-6">Premiação · louvor · pista de dança · o mistério do Troféu Rocket</p>
          </Reveal>
        </section>

        {/* ============ FAQ ============ */}
        <section className="max-w-3xl mx-auto px-4 py-24 md:py-32 w-full">
          <Reveal>
            <SectionKicker index="06" align="center">Dúvidas</SectionKicker>
            <h2 className="font-display text-2xl sm:text-3xl text-center mb-10">Perguntas frequentes</h2>
            <Accordion type="single" collapsible className="border-y border-[#2A1A1C]">
              {FAQ.map((item, i) => (
                <AccordionItem key={item.q} value={`faq-${i}`}>
                  <AccordionTrigger>{item.q}</AccordionTrigger>
                  <AccordionContent>{item.a}</AccordionContent>
                </AccordionItem>
              ))}
            </Accordion>
          </Reveal>
        </section>

        {/* ============ FECHAMENTO ============ */}
        <section className="relative overflow-hidden">
          <div className="absolute inset-0 bg-[url('/img/gala/gala-palco.jpg')] bg-cover bg-center opacity-60" aria-hidden />
          <div className="absolute inset-0 bg-gradient-to-b from-[#0E0B0C] via-[#0E0B0C]/40 to-[#0E0B0C]/80" />
          <Reveal className="relative max-w-3xl mx-auto px-4 py-28 md:py-36 text-center">
            <h2 className="font-display text-2xl sm:text-3xl md:text-4xl leading-snug">{COPY.closing[0]}</h2>
            <p className="font-script text-4xl sm:text-5xl text-[#C9A45C] mt-6">{COPY.closing[1]}</p>
            <button onClick={scrollToTickets} className="btn-carpet px-10 py-4 mt-12 text-[11px] inline-flex items-center gap-3">
              <span>Comprar ingresso</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </Reveal>
        </section>
      </main>

      {/* ============ FOOTER ============ */}
      <footer className="no-print border-t border-[#C9A45C]/25 py-6 px-4">
        <div className="max-w-6xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-4 text-center sm:text-left">
          <div className="flex items-center gap-3">
            <RocketTrophyIcon className="w-4 h-6" color="#C9A45C" />
            <span className="font-label text-[8px] text-[#B8ADA0]">{BRAND.title} · {BRAND.organizer}</span>
          </div>
          <div className="flex items-center gap-5 font-label text-[8px] text-[#B8ADA0]">
            <a href={BRAND.instagramUrl} target="_blank" rel="noreferrer" className="hover:text-[#C9A45C] flex items-center gap-1.5 transition-colors">
              <AtSign className="w-3 h-3" />
              <span>{BRAND.instagram}</span>
            </a>
            <button onClick={() => setIsShareOpen(true)} className="hover:text-[#C9A45C] flex items-center gap-1.5 transition-colors">
              <QrCode className="w-3 h-3" />
              <span>Compartilhar</span>
            </button>
            <Link href="/admin" className="hover:text-[#C9A45C] flex items-center gap-1.5 transition-colors">
              <Lock className="w-2.5 h-2.5" />
              <span>Admin</span>
            </Link>
          </div>
        </div>
      </footer>

      <CheckoutModal product={checkoutProduct} initialCoupon={couponCode} onClose={() => setCheckoutProduct(null)} />
      <FindOrderModal isOpen={isFindOpen} onClose={() => setIsFindOpen(false)} />
      <ShareSiteQrModal isOpen={isShareOpen} onClose={() => setIsShareOpen(false)} />
      <EntryGate />
    </div>
  );
}
