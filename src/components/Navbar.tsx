'use client';

import React from 'react';
import { Ticket } from 'lucide-react';
import { RocketTrophyIcon } from './RocketTrophyIcon';
import { GALA } from '@/lib/event';

interface NavbarProps {
  onOpenMyTickets: () => void;
  onBuy?: () => void;
}

export function Navbar({ onOpenMyTickets, onBuy }: NavbarProps) {
  return (
    <header className="no-print w-full border-b border-[#C9A45C]/25 bg-[#0E0B0C]/85 backdrop-blur-md sticky top-0 z-40">
      <div className="max-w-6xl mx-auto px-3 sm:px-4 h-16 flex items-center justify-between gap-2">
        <a href="#topo" className="flex items-center gap-2 sm:gap-3 min-w-0">
          <RocketTrophyIcon className="w-5 h-8 sm:w-6 sm:h-9 shrink-0" color="#C9A45C" />
          <div className="min-w-0">
            <span className="font-display text-[13px] sm:text-lg text-[#F3ECE2] block leading-none tracking-[0.08em] sm:tracking-[0.12em] whitespace-nowrap">
              ROCKET GALA <span className="text-[#C9A45C]">26&apos;</span>
            </span>
            <span className="font-label text-[8px] text-[#B8ADA0] hidden sm:block mt-1">
              {GALA.dateShort} · {GALA.timeLabel} · LAGOINHA SJC
            </span>
          </div>
        </a>

        <nav className="flex items-center gap-1 sm:gap-3 shrink-0">
          <button
            onClick={onOpenMyTickets}
            aria-label="Meus ingressos"
            className="flex items-center gap-2 px-2.5 sm:px-3 py-2 font-label text-[9px] text-[#F3ECE2]/80 hover:text-[#C9A45C] transition-colors"
          >
            <Ticket className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-[#C9A45C]" />
            <span className="hidden sm:inline">Meus ingressos</span>
          </button>
          {onBuy && (
            <button onClick={onBuy} className="btn-gold-outline px-3.5 sm:px-4 py-2 text-[9px]">
              Comprar
            </button>
          )}
        </nav>
      </div>
    </header>
  );
}
