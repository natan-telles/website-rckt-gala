'use client';

import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import type { PublicTicket } from '@/types/database';
import { ACCESS_LABELS, DAY, GALA } from '@/lib/event';
import { RocketTrophyIcon } from './RocketTrophyIcon';

// Cartões dos ingressos (um por convidado) com o mesmo QR Code que a portaria lê
function TicketCard({ ticket, index, total }: { ticket: PublicTicket; index: number; total: number }) {
  const [qr, setQr] = useState('');

  useEffect(() => {
    QRCode.toDataURL(ticket.ticket_code, { width: 220, margin: 1, color: { dark: '#0E0B0C', light: '#FFFFFF' } })
      .then(setQr)
      .catch((err) => console.error('Erro ao gerar QR Code:', err));
  }, [ticket.ticket_code]);

  return (
    <article className="bg-[#160F10] border border-[#C9A45C]/60 text-[#F3ECE2] overflow-hidden">
      <div className="bg-[#6B0F1A] px-5 py-4 border-b border-[#C9A45C]/60 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <RocketTrophyIcon className="w-5 h-8" color="#C9A45C" />
          <div>
            <span className="font-display text-base block leading-none text-[#C9A45C]">Rocket Gala 26&apos;</span>
            <span className="font-label text-[8px] text-[#F3ECE2]/80 block mt-1">{ACCESS_LABELS[ticket.access].events}</span>
          </div>
        </div>
        {total > 1 && <span className="font-label text-[8px] text-[#F3ECE2]/80">{index + 1} / {total}</span>}
      </div>

      <div className="p-5 text-center">
        <span className="font-label text-[8px] text-[#7A6F66] block mb-1">Convidado</span>
        <span className="font-display text-lg block leading-tight mb-4">{ticket.attendee_name}</span>
        <div className="inline-block p-2.5 bg-white border border-[#C9A45C]">
          {qr ? (
            // eslint-disable-next-line @next/next/no-img-element -- data URL gerada localmente
            <img src={qr} alt={`QR Code do ingresso ${ticket.ticket_code}`} className="w-40 h-40" />
          ) : (
            <div className="w-40 h-40 bg-zinc-200 animate-pulse" />
          )}
        </div>
        <span className="font-display text-xl text-[#C9A45C] tracking-[0.2em] block mt-4">{ticket.ticket_code}</span>
        <span className="font-label text-[8px] text-[#7A6F66] block mt-2">Apresente na portaria</span>
      </div>

      <div className="px-5 py-3 border-t border-[#2A1A1C] text-[10px] text-[#B8ADA0] leading-relaxed">
        {ticket.access !== 'day' && (
          <p>
            <strong className="text-[#C9A45C]">Rocket Gala</strong> · {GALA.weekday}, {GALA.dateLabel} · {GALA.timeLabel} · {GALA.venue}
          </p>
        )}
        {ticket.access !== 'gala' && (
          <p>
            <strong className="text-[#C9A45C]">Rocket Day</strong> · {DAY.weekday}, {DAY.dateLabel} · {DAY.timeLabel}
          </p>
        )}
      </div>
    </article>
  );
}

export function TicketsList({ tickets }: { tickets: PublicTicket[] }) {
  return (
    <div className={`grid gap-4 ${tickets.length > 1 ? 'md:grid-cols-2 lg:grid-cols-3' : ''}`}>
      {tickets.map((ticket, i) => (
        <TicketCard key={ticket.ticket_code} ticket={ticket} index={i} total={tickets.length} />
      ))}
    </div>
  );
}
