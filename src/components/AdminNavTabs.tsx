'use client';

import React, { useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { ListOrdered, BarChart3, Ticket, ScanLine, ScrollText, Trophy, type LucideIcon } from 'lucide-react';

export type AdminTab = 'orders' | 'products' | 'checkin' | 'votacao' | 'analytics' | 'logs';

const TABS: Array<{ id: AdminTab; href: string; label: string; shortLabel: string; Icon: LucideIcon }> = [
  { id: 'orders', href: '/admin', label: 'Pedidos & Ingressos', shortLabel: 'Pedidos', Icon: ListOrdered },
  { id: 'products', href: '/admin/products', label: 'Preços & Cupons', shortLabel: 'Preços', Icon: Ticket },
  { id: 'checkin', href: '/admin/checkin', label: 'Portaria / Check-in', shortLabel: 'Portaria', Icon: ScanLine },
  { id: 'votacao', href: '/admin/votacao', label: 'Premiação', shortLabel: 'Votos', Icon: Trophy },
  { id: 'analytics', href: '/admin/analytics', label: 'Métricas', shortLabel: 'Métricas', Icon: BarChart3 },
  { id: 'logs', href: '/admin/logs', label: 'Logs', shortLabel: 'Logs', Icon: ScrollText },
];

const subscribeNoop = () => () => {};
const useMounted = () => useSyncExternalStore(subscribeNoop, () => true, () => false);

/**
 * Navegação do admin.
 * - Desktop (md+): abas horizontais no cabeçalho.
 * - Celular: ilha flutuante fixa no rodapé, renderizada direto no <body> (portal) para
 *   nenhum ancestral com transform/overflow interferir no position: fixed.
 *   As páginas usam `pb-28 md:pb-8` no container para o conteúdo não ficar atrás da ilha.
 */
export function AdminNavTabs({ activeTab }: { activeTab: AdminTab }) {
  const mounted = useMounted();

  const island = (
    <nav aria-label="Navegação do admin" className="md:hidden fixed inset-x-0 z-50 flex justify-center pointer-events-none bottom-[calc(0.75rem+env(safe-area-inset-bottom))]">
      <div className="pointer-events-auto flex items-center gap-0.5 px-1.5 py-1.5 rounded-full bg-[#160F10]/92 backdrop-blur-xl border border-[#C9A45C]/50 shadow-[0_10px_40px_rgba(0,0,0,0.65),inset_0_0_0_1px_rgba(201,164,92,0.12)]">
        {TABS.map(({ id, href, shortLabel, Icon }) => {
          const active = activeTab === id;
          return (
            <Link
              key={id}
              href={href}
              aria-current={active ? 'page' : undefined}
              className={`flex flex-col items-center justify-center gap-0.5 min-w-[52px] px-1.5 py-2 rounded-full transition-all ${active ? 'bg-[#C9A45C] text-[#0E0B0C]' : 'text-[#B8ADA0] active:bg-[#C9A45C]/15'}`}
            >
              <Icon className={`w-5 h-5 ${active ? 'text-[#0E0B0C]' : 'text-[#C9A45C]'}`} />
              <span className={`text-[9px] uppercase tracking-wide leading-none ${active ? 'font-semibold' : ''}`}>{shortLabel}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );

  return (
    <>
      <div className="hidden md:flex items-center gap-2 text-xs mt-6">
        {TABS.map(({ id, href, label, Icon }) =>
          activeTab === id ? (
            <div key={id} className="px-4 py-2.5 rounded-md [corner-shape:bevel] bg-[#C9A45C] text-[#0E0B0C] font-label text-[9px] flex items-center gap-2">
              <Icon className="w-3.5 h-3.5" />
              <span>{label}</span>
            </div>
          ) : (
            <Link
              key={id}
              href={href}
              className="px-4 py-2.5 rounded-md [corner-shape:bevel] bg-[#160F10] hover:bg-[#1F1416] text-[#B8ADA0] hover:text-[#F3ECE2] border border-[#2A1A1C] hover:border-[#C9A45C]/60 font-label text-[9px] transition-all flex items-center gap-2"
            >
              <Icon className="w-3.5 h-3.5 text-[#C9A45C]" />
              <span>{label}</span>
            </Link>
          )
        )}
      </div>

      {mounted ? createPortal(island, document.body) : null}
    </>
  );
}
