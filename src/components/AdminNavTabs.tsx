'use client';

import React from 'react';
import Link from 'next/link';
import { ListOrdered, BarChart3, Ticket, ScanLine, ScrollText, type LucideIcon } from 'lucide-react';

export type AdminTab = 'orders' | 'products' | 'checkin' | 'analytics' | 'logs';

const TABS: Array<{ id: AdminTab; href: string; label: string; shortLabel: string; Icon: LucideIcon }> = [
  { id: 'orders', href: '/admin', label: 'Pedidos & Ingressos', shortLabel: 'Pedidos', Icon: ListOrdered },
  { id: 'products', href: '/admin/products', label: 'Tipos & Preços', shortLabel: 'Preços', Icon: Ticket },
  { id: 'checkin', href: '/admin/checkin', label: 'Portaria / Check-in', shortLabel: 'Portaria', Icon: ScanLine },
  { id: 'analytics', href: '/admin/analytics', label: 'Métricas', shortLabel: 'Métricas', Icon: BarChart3 },
  { id: 'logs', href: '/admin/logs', label: 'Logs', shortLabel: 'Logs', Icon: ScrollText },
];

/**
 * Navegação do admin.
 * - Desktop (md+): abas horizontais no cabeçalho.
 * - Celular: ilha flutuante fixa no rodapé, só com ícones.
 *   As páginas usam `pb-28 md:pb-8` no container para o conteúdo não ficar atrás da ilha.
 */
export function AdminNavTabs({ activeTab }: { activeTab: AdminTab }) {
  return (
    <>
      <div className="hidden md:flex items-center gap-2 text-xs mt-6">
        {TABS.map(({ id, href, label, Icon }) =>
          activeTab === id ? (
            <div key={id} className="px-4 py-2.5 bg-[#C9A45C] text-[#0E0B0C] font-label text-[9px] flex items-center gap-2">
              <Icon className="w-3.5 h-3.5" />
              <span>{label}</span>
            </div>
          ) : (
            <Link
              key={id}
              href={href}
              className="px-4 py-2.5 bg-[#160F10] hover:bg-[#1F1416] text-[#B8ADA0] hover:text-[#F3ECE2] border border-[#2A1A1C] hover:border-[#C9A45C]/60 font-label text-[9px] transition-all flex items-center gap-2"
            >
              <Icon className="w-3.5 h-3.5 text-[#C9A45C]" />
              <span>{label}</span>
            </Link>
          )
        )}
      </div>

      <nav aria-label="Navegação do admin" className="md:hidden fixed left-1/2 -translate-x-1/2 z-40 bottom-[calc(0.75rem+env(safe-area-inset-bottom))]">
        <div className="flex items-center gap-1 px-2 py-1.5 rounded-full bg-[#160F10]/90 backdrop-blur-xl border border-[#C9A45C]/40 shadow-[0_10px_40px_rgba(0,0,0,0.6)]">
          {TABS.map(({ id, href, shortLabel, Icon }) => {
            const active = activeTab === id;
            return (
              <Link
                key={id}
                href={href}
                aria-current={active ? 'page' : undefined}
                className={`flex flex-col items-center justify-center gap-0.5 min-w-[56px] px-2 py-1.5 rounded-full transition-all ${active ? 'bg-[#C9A45C] text-[#0E0B0C]' : 'text-[#B8ADA0]'}`}
              >
                <Icon className={`w-5 h-5 ${active ? 'text-[#0E0B0C]' : 'text-[#C9A45C]'}`} />
                <span className={`text-[9px] uppercase tracking-wide leading-none ${active ? 'font-semibold' : ''}`}>{shortLabel}</span>
              </Link>
            );
          })}
        </div>
      </nav>
    </>
  );
}
