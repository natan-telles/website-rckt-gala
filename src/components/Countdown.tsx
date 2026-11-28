'use client';

import React, { useEffect, useState } from 'react';
import { GALA } from '@/lib/event';

// As cortinas se abrem: 18/12/2026, 19h30 (horário de Brasília)
const EVENT_START = new Date(GALA.startsAt).getTime();

function getRemaining() {
  const diff = Math.max(0, EVENT_START - Date.now());
  return {
    dias: Math.floor(diff / 86_400_000),
    horas: Math.floor((diff / 3_600_000) % 24),
    min: Math.floor((diff / 60_000) % 60),
    seg: Math.floor((diff / 1000) % 60),
  };
}

export function Countdown({ className = '' }: { className?: string }) {
  // Só calcula no cliente para não divergir do HTML do servidor
  const [remaining, setRemaining] = useState<ReturnType<typeof getRemaining> | null>(null);

  useEffect(() => {
    const tick = () => setRemaining(getRemaining());
    const first = setTimeout(tick, 0);
    const id = setInterval(tick, 1000);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, []);

  const units: Array<[string, number | undefined]> = [
    ['DIAS', remaining?.dias],
    ['HORAS', remaining?.horas],
    ['MIN', remaining?.min],
    ['SEG', remaining?.seg],
  ];

  return (
    <div className={`flex items-stretch gap-3 sm:gap-5 ${className}`} aria-label="Contagem regressiva para a Rocket Gala">
      {units.map(([label, value], i) => (
        <React.Fragment key={label}>
          <div className="text-center min-w-[52px]">
            <span className="block font-display text-3xl sm:text-4xl text-[#F3ECE2] tabular-nums leading-none">
              {value === undefined ? '--' : String(value).padStart(2, '0')}
            </span>
            <span className="block font-label text-[8px] text-[#C9A45C] mt-2">{label}</span>
          </div>
          {i < units.length - 1 && (
            <span className="self-start pt-1 text-[#C9A45C]/60 font-display text-2xl" aria-hidden>
              ·
            </span>
          )}
        </React.Fragment>
      ))}
    </div>
  );
}
