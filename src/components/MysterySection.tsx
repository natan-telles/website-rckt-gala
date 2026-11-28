'use client';

import React, { useEffect, useRef } from 'react';
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { RocketTrophyIcon } from './RocketTrophyIcon';
import { GALA } from '@/lib/event';

gsap.registerPlugin(ScrollTrigger);

// Carimbos do "dossiê" do caso (horários e lugares, como num roteiro de cinema)
const STAMPS: Array<{ time: string; label: string }> = [
  { time: GALA.timeLabel, label: 'As cortinas se abrem' },
  { time: '??H??', label: 'O Troféu Rocket desaparece' },
  { time: '??H??', label: 'O culpado é revelado' },
];

const LINES = [
  { text: 'O Troféu Rocket foi roubado.', kind: 'display' },
  { text: 'Quem foi? E onde ele está?', kind: 'display' },
  { text: 'Nada é aleatório. Cada detalhe é uma pista.', kind: 'script' },
  { text: 'Junte as pistas, reúna sua equipe e descubra o culpado.', kind: 'body' },
] as const;

// Seção "O mistério": as frases entram desfocadas e ganham foco uma a uma conforme
// você rola (efeito de lente de cinema), o troféu gira devagar e a linha do caso se desenha.
export function MysterySection({ kicker }: { kicker: React.ReactNode }) {
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    const section = ref.current;
    if (!section) return;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduceMotion) return;

    const ctx = gsap.context(() => {
      // Foco / desfoque frase a frase
      gsap.utils.toArray<HTMLElement>('.mystery-line').forEach((el) => {
        gsap.fromTo(
          el,
          { filter: 'blur(16px)', opacity: 0.08, y: 14 },
          {
            filter: 'blur(0px)',
            opacity: 1,
            y: 0,
            ease: 'none',
            scrollTrigger: { trigger: el, start: 'top 88%', end: 'top 50%', scrub: true },
          }
        );
      });

      // Troféu gira devagar enquanto a seção passa
      gsap.fromTo(
        '.mystery-trophy',
        { rotateY: -40, opacity: 0.4 },
        { rotateY: 40, opacity: 1, ease: 'none', scrollTrigger: { trigger: section, start: 'top 80%', end: 'bottom 20%', scrub: true } }
      );

      // Linha do caso se desenha e os carimbos aparecem em sequência
      gsap.fromTo('.case-line', { scaleX: 0 }, { scaleX: 1, ease: 'none', transformOrigin: 'left center', scrollTrigger: { trigger: '.case-row', start: 'top 85%', end: 'top 45%', scrub: true } });
      gsap.fromTo('.case-stamp', { opacity: 0, y: 10 }, { opacity: 1, y: 0, stagger: 0.25, ease: 'none', scrollTrigger: { trigger: '.case-row', start: 'top 85%', end: 'top 40%', scrub: true } });
    }, section);

    return () => ctx.revert();
  }, []);

  return (
    <section ref={ref} className="relative overflow-hidden bg-gradient-to-b from-[#0E0B0C] via-[#3D0A10]/60 to-[#0E0B0C]">
      <div className="relative max-w-4xl mx-auto px-4 py-28 md:py-40 text-center">
        {kicker}

        <div className="mystery-trophy mx-auto mb-10 w-fit [perspective:800px]">
          <RocketTrophyIcon className="w-14 h-[84px] mx-auto" color="#C9A45C" />
        </div>

        <h2 className="mystery-line font-display text-3xl sm:text-4xl md:text-5xl leading-[1.05] text-balance max-w-3xl mx-auto will-change-[filter,opacity]">{LINES[0].text}</h2>
        <p className="mystery-line font-display text-2xl sm:text-3xl md:text-4xl leading-[1.05] text-[#B8ADA0] mt-4 will-change-[filter,opacity]">{LINES[1].text}</p>
        <p className="mystery-line font-script text-3xl sm:text-4xl text-[#C9A45C] mt-10 will-change-[filter,opacity]">{LINES[2].text}</p>
        <p className="mystery-line text-sm text-[#B8ADA0] leading-loose mt-8 max-w-md mx-auto font-light will-change-[filter,opacity]">{LINES[3].text}</p>

        {/* Dossiê do caso */}
        <div className="case-row mt-20 text-left">
          <div className="flex items-center gap-3 mb-5">
            <span className="font-label text-[8px] text-[#C9A45C]">Dossiê · Caso Troféu Rocket · {GALA.dateShort}</span>
            <span className="case-line h-px flex-1 bg-[#C9A45C]/60" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 sm:gap-4">
            {STAMPS.map((stamp, i) => (
              <div key={stamp.label} className="case-stamp border-l border-[#C9A45C]/40 pl-4">
                <span className="font-label text-[8px] text-[#7A6F66] block">{String(i + 1).padStart(2, '0')} · {stamp.time}</span>
                <span className="font-display text-sm normal-case tracking-normal text-[#F3ECE2] block mt-1.5">{stamp.label}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
