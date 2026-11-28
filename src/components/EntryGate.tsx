'use client';

import React, { useEffect, useRef, useSyncExternalStore } from 'react';
import { ArrowRight } from 'lucide-react';
import { gsap } from 'gsap';
import { RocketTrophyIcon } from './RocketTrophyIcon';
import { BRAND, GALA } from '@/lib/event';

// Portão de entrada: um "convite lacrado" que se abre antes do site, só na primeira visita
// da sessão (sessionStorage). ?convite=1 na URL força mostrar de novo.
const SEEN_KEY = 'rocket_gala_gate_seen';
const listeners = new Set<() => void>();
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => listeners.delete(cb);
};
const readSeen = () => {
  if (typeof window === 'undefined') return true;
  if (new URLSearchParams(window.location.search).get('convite') === '1' && !sessionStorage.getItem(`${SEEN_KEY}_forced`)) return false;
  return sessionStorage.getItem(SEEN_KEY) === '1';
};
function markSeen() {
  sessionStorage.setItem(SEEN_KEY, '1');
  sessionStorage.setItem(`${SEEN_KEY}_forced`, '1');
  listeners.forEach((cb) => cb());
}

/** true quando o portão já foi dispensado (ou no servidor, onde ele nunca aparece) */
export function useGateSeen() {
  return useSyncExternalStore(subscribe, readSeen, () => true);
}

const INVITE_LINES = [
  `> CONVITE Nº 0417-R · ${BRAND.title}`,
  `  LAGOINHA SJC · ROCKET · ${GALA.weekday}, ${GALA.dateLabel} · ${GALA.timeLabel}`,
  '  DRESS CODE: GALA. TRAJE DE TAPETE VERMELHO.',
  '  UMA NOITE DE GALA. UM TROFÉU DESAPARECIDO. VOCÊ É O CONVIDADO.',
  '  ESTE CONVITE É PESSOAL. NÃO COMPARTILHE AS PISTAS.',
];

export function EntryGate() {
  const seen = useGateSeen();
  if (seen) return null;
  return <Gate />;
}

function Gate() {
  const rootRef = useRef<HTMLDivElement>(null);
  const linesRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const actionsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = rootRef.current;
    const linesEl = linesRef.current;
    if (!root || !linesEl) return;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    // Trava o scroll da página enquanto o convite está fechado
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const lineEls = Array.from(linesEl.querySelectorAll<HTMLElement>('[data-line]'));
    const ctx = gsap.context(() => {
      const tl = gsap.timeline();
      tl.fromTo(root.querySelector('.gate-card'), { opacity: 0, y: 16 }, { opacity: 1, y: 0, duration: 0.6, ease: 'power2.out' });

      // Máquina de escrever: escreve cada linha caractere a caractere
      lineEls.forEach((el, i) => {
        const full = INVITE_LINES[i];
        const state = { n: 0 };
        tl.to(state, {
          n: full.length,
          duration: reduceMotion ? 0 : Math.min(1.4, full.length * 0.018),
          ease: 'none',
          onUpdate: () => {
            el.textContent = full.slice(0, Math.round(state.n));
          },
        }, i === 0 ? '>' : '>-0.05');
      });

      tl.fromTo(barRef.current, { scaleX: 0 }, { scaleX: 1, transformOrigin: 'left center', duration: reduceMotion ? 0 : 1.2, ease: 'power1.inOut' }, '>-0.3')
        .fromTo(actionsRef.current, { opacity: 0, y: 8, pointerEvents: 'none' }, { opacity: 1, y: 0, pointerEvents: 'auto', duration: 0.5 }, '>-0.2');
    }, root);

    return () => {
      ctx.revert();
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  const open = () => {
    const root = rootRef.current;
    if (!root) return markSeen();
    gsap.to(root, { opacity: 0, duration: 0.7, ease: 'power2.inOut', onComplete: markSeen });
  };

  return (
    <div ref={rootRef} className="fixed inset-0 z-[70] bg-[#0E0B0C] flex items-center justify-center p-4" role="dialog" aria-label="Convite da Rocket Gala">
      <div className="absolute inset-0 grain-overlay opacity-[0.08] pointer-events-none" />
      <div className="gate-card relative w-full max-w-2xl border border-[#C9A45C]/50 bg-[#160F10]/80 backdrop-blur-sm">
        <div className="flex items-center justify-between px-5 py-3 border-b border-[#C9A45C]/30">
          <span className="font-label text-[8px] text-[#B8ADA0]">Rocket · Convite lacrado</span>
          <RocketTrophyIcon className="w-4 h-6" color="#C9A45C" />
        </div>

        <div ref={linesRef} className="px-5 py-6 font-mono text-[11px] sm:text-xs leading-7 text-[#F3ECE2] min-h-[13rem] whitespace-pre-wrap">
          {INVITE_LINES.map((_, i) => (
            <div key={i} data-line className={i === 0 ? 'text-[#C9A45C]' : 'text-[#B8ADA0]'} />
          ))}
        </div>

        <div className="px-5 py-3 border-t border-[#C9A45C]/30 flex items-center gap-3">
          <span className="font-label text-[8px] text-[#B8ADA0] shrink-0">Abrindo o convite</span>
          <div className="flex-1 h-1 bg-[#0E0B0C] overflow-hidden">
            <div ref={barRef} className="h-full w-full bg-[#C9A45C] scale-x-0" />
          </div>
        </div>
      </div>

      <div ref={actionsRef} className="absolute bottom-10 left-0 right-0 flex flex-col items-center gap-3 opacity-0">
        <button onClick={open} className="btn-carpet px-10 py-4 text-[10px] flex items-center gap-3">
          <span>Abrir o convite</span>
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
