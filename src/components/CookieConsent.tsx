'use client';

import React, { useSyncExternalStore } from 'react';
import { usePathname } from 'next/navigation';

// Consentimento de cookies guardado no localStorage, exposto como store (mesmo padrão do
// EntryGate / admin-session): sem setState em effect, e o PageViewTracker reage na hora.
// 'accepted' libera cidade/UF aproximadas no tracking; 'essential' mantém só a contagem anônima.
const CONSENT_KEY = 'rg_consent';

export type ConsentState = 'unknown' | 'accepted' | 'essential';

const listeners = new Set<() => void>();

function subscribe(cb: () => void) {
  listeners.add(cb);
  window.addEventListener('storage', cb);
  return () => {
    listeners.delete(cb);
    window.removeEventListener('storage', cb);
  };
}

function readConsent(): ConsentState {
  try {
    const value = localStorage.getItem(CONSENT_KEY);
    return value === 'accepted' || value === 'essential' ? value : 'unknown';
  } catch {
    return 'unknown';
  }
}

export function setConsent(value: Exclude<ConsentState, 'unknown'>) {
  try {
    localStorage.setItem(CONSENT_KEY, value);
  } catch {
    // Storage bloqueado (modo privado restrito): o banner volta na próxima visita
  }
  listeners.forEach((cb) => cb());
}

/** Estado do consentimento; null = ainda no servidor (sem localStorage) */
export function useConsent(): ConsentState | null {
  return useSyncExternalStore(subscribe, readConsent, () => null);
}

const MESSAGE =
  'Contamos as visitas de forma anônima, sem guardar seu IP. Se você aceitar, também registramos sua cidade e estado aproximados para sabermos de onde vêm os convidados.';

// Banner fixo no rodapé: só enquanto o visitante não decidiu e nunca no painel.
export function CookieConsent() {
  const consent = useConsent();
  const pathname = usePathname();
  if (consent !== 'unknown' || pathname.startsWith('/admin')) return null;

  return (
    <div className="fixed bottom-0 inset-x-0 z-[60] p-3 sm:p-4" role="region" aria-label="Aviso de cookies">
      <div className="mx-auto max-w-3xl bg-[#160F10] border border-[#2A1A1C] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center gap-4 shadow-[0_10px_40px_rgba(0,0,0,0.5)]">
        <p className="flex-1 text-xs leading-relaxed text-[#B8ADA0]">{MESSAGE}</p>
        <div className="flex gap-2 shrink-0">
          <button type="button" onClick={() => setConsent('essential')} className="btn-gold-outline px-4 py-3 text-[9px]">
            Só o essencial
          </button>
          <button type="button" onClick={() => setConsent('accepted')} className="btn-carpet px-5 py-3 text-[9px]">
            Aceitar
          </button>
        </div>
      </div>
    </div>
  );
}
