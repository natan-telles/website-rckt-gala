'use client';

import React, { useEffect, useRef } from 'react';
import { ArrowRight, ChevronDown, Search } from 'lucide-react';
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { Countdown } from './Countdown';
import { GoldDust } from './GoldDust';
import { RocketTrophyIcon } from './RocketTrophyIcon';
import { BRAND, GALA } from '@/lib/event';

gsap.registerPlugin(ScrollTrigger);

interface HeroCurtainProps {
  onBuy: () => void;
  onFind: () => void;
  /** false enquanto o portão de entrada está na frente: segura a animação de entrada */
  ready?: boolean;
}

// Hero em dois atos, dirigido pelo scroll (GSAP ScrollTrigger, seção fixada):
//   Ato 1 — cortina fechada com o título, data, countdown e botões.
//   Ato 2 — a cortina se abre e revela o palco: holofote dourado, poeira na luz e o troféu.
export function HeroCurtain({ onBuy, onFind, ready = true }: HeroCurtainProps) {
  const sectionRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const section = sectionRef.current;
    if (!section) return;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const ctx = gsap.context(() => {
      const tl = gsap.timeline({
        scrollTrigger: {
          trigger: section,
          start: 'top 64px', // abaixo da navbar fixa
          end: '+=120%',
          pin: true,
          scrub: reduceMotion ? false : 0.7,
          anticipatePin: 1,
        },
      });

      tl.to('.hero-act1', { opacity: 0, scale: 0.94, y: -30, duration: 0.3, ease: 'power1.in' }, 0)
        .to('.curtain-half-left', { xPercent: -104, duration: 1, ease: 'power2.inOut' }, 0.05)
        .to('.curtain-half-right', { xPercent: 104, duration: 1, ease: 'power2.inOut' }, 0.05)
        .fromTo('.stage-spot', { opacity: 0 }, { opacity: 1, duration: 0.6, ease: 'power1.out' }, 0.3)
        .fromTo('.stage-trophy', { opacity: 0, y: 40, scale: 0.8 }, { opacity: 1, y: 0, scale: 1, duration: 0.5, ease: 'power2.out' }, 0.45)
        .fromTo('.stage-text', { opacity: 0, y: 24 }, { opacity: 1, y: 0, duration: 0.45, ease: 'power2.out', stagger: 0.08 }, 0.6);
    }, section);

    return () => ctx.revert();
  }, []);

  return (
    <section
      ref={sectionRef}
      className={`hero-wrap relative h-[calc(100svh-64px)] min-h-[560px] overflow-hidden bg-[#0E0B0C] ${ready ? 'is-ready' : ''}`}
    >
      {/* ===== ATO 2: PALCO (fica atrás da cortina) ===== */}
      <div className="absolute inset-0">
        {/* feixe do holofote */}
        <div className="stage-spot absolute inset-0 opacity-0">
          <div className="spotlight-cone absolute inset-x-0 top-0 h-full" />
          <div className="absolute left-1/2 -translate-x-1/2 bottom-[8%] w-[70vw] max-w-[760px] h-24 rounded-[100%] bg-[#C9A45C]/20 blur-3xl" />
          <GoldDust className="absolute inset-0 w-full h-full" />
        </div>

        <div className="relative h-full flex flex-col items-center justify-center text-center px-4">
          <div className="stage-trophy opacity-0 mb-8">
            <RocketTrophyIcon className="w-16 h-24 sm:w-20 sm:h-[120px] drop-shadow-[0_0_40px_rgba(201,164,92,0.45)]" color="#E8C878" />
          </div>
          <p className="stage-text opacity-0 font-script text-4xl sm:text-6xl text-[#F3ECE2]">As cortinas vão se abrir.</p>
          <p className="stage-text opacity-0 font-label text-[9px] sm:text-[10px] text-[#C9A45C] mt-6 max-w-md leading-loose">
            Prepare seu coração para o que vamos viver.
          </p>
          <div className="stage-text opacity-0 mt-10 flex flex-col sm:flex-row items-center gap-4">
            <button onClick={onBuy} className="btn-carpet px-10 py-4 text-[11px] flex items-center gap-3">
              <span>Comprar ingresso</span>
              <ArrowRight className="w-4 h-4" />
            </button>
            <span className="font-label text-[8px] text-[#7A6F66]">{GALA.dateLabel} · {GALA.timeLabel}</span>
          </div>
        </div>
      </div>

      {/* ===== CORTINA (duas metades que se abrem) ===== */}
      <div className="curtain-half curtain-half-left absolute inset-y-0 left-0 w-1/2" />
      <div className="curtain-half curtain-half-right absolute inset-y-0 right-0 w-1/2" />
      {/* sanefa (bandô) no topo */}
      <div className="absolute inset-x-0 top-0 h-16 bg-gradient-to-b from-[#0E0B0C] to-transparent pointer-events-none" />

      {/* ===== ATO 1: TÍTULO SOBRE A CORTINA ===== */}
      <div className="hero-act1 absolute inset-0 flex items-center justify-center">
        <div className="relative max-w-5xl mx-auto px-4 text-center">
          <div className="rise-1 flex items-center justify-center gap-4 mb-8">
            <span className="h-px w-12 bg-[#C9A45C]/80" />
            <span className="font-label text-[9px] sm:text-[10px] text-[#F3ECE2]/85">Lagoinha SJC · Rocket</span>
            <span className="h-px w-12 bg-[#C9A45C]/80" />
          </div>

          <div className="rise-2 flex justify-center mb-6">
            <RocketTrophyIcon className="w-12 h-[72px]" color="#C9A45C" />
          </div>

          <h1 className="rise-2 font-display text-[2.6rem] leading-[0.95] sm:text-6xl md:text-7xl lg:text-[5.5rem] md:whitespace-nowrap text-[#C9A45C] tracking-[0.06em]">
            ROCKET GALA
            <span className="block sm:inline"> 26&apos;</span>
          </h1>

          <p className="rise-3 font-script text-4xl sm:text-5xl md:text-6xl text-[#F3ECE2] mt-4 sm:mt-6">{BRAND.tagline}</p>

          <p className="rise-3 font-label text-[9px] sm:text-[10px] text-[#F3ECE2]/80 mt-8 leading-loose">
            {GALA.dateLabel} · {GALA.timeLabel} · Black Tie
          </p>

          <div className="rise-4 mt-10 flex justify-center">
            <Countdown />
          </div>

          <div className="rise-4 mt-12 flex flex-col sm:flex-row items-center justify-center gap-4">
            <button onClick={onBuy} className="btn-carpet px-10 py-4 text-[11px] flex items-center gap-3">
              <span>Comprar ingresso</span>
              <ArrowRight className="w-4 h-4" />
            </button>
            <button onClick={onFind} className="btn-gold-outline px-8 py-4 text-[10px] flex items-center gap-2">
              <Search className="w-3.5 h-3.5" />
              <span>Meus ingressos</span>
            </button>
          </div>
        </div>

        <div className="absolute bottom-6 left-1/2 -translate-x-1/2 flex flex-col items-center gap-1 font-label text-[8px] text-[#F3ECE2]/50">
          <span>Role para abrir as cortinas</span>
          <ChevronDown className="w-4 h-4 animate-bounce text-[#C9A45C]" />
        </div>
      </div>
    </section>
  );
}
