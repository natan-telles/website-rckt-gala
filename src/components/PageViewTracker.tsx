'use client';

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { useConsent } from './CookieConsent';
import { readSource } from '@/lib/traffic-source';
import type { TrackPageViewInput } from '@/types/database';

// Contagem de acessos disparada do browser. Fica aqui (e não num Server Component ou em
// after()) porque as páginas são estáticas com cacheComponents: no servidor o "acesso"
// rodaria uma vez no build, não por visitante. Um POST pequeno por página vista, keepalive
// para sobreviver à navegação; o id da sessão é aleatório e vive só no sessionStorage.
const SESSION_KEY = 'rg_sid';

function getSessionId(): string | null {
  if (typeof crypto === 'undefined' || typeof crypto.randomUUID !== 'function') return null;
  try {
    const existing = sessionStorage.getItem(SESSION_KEY);
    if (existing) return existing;
    const id = crypto.randomUUID();
    sessionStorage.setItem(SESSION_KEY, id);
    return id;
  } catch {
    return null;
  }
}

export function PageViewTracker() {
  const pathname = usePathname();
  const consent = useConsent();
  const lastPath = useRef<string | null>(null);

  useEffect(() => {
    // null = ainda hidratando (snapshot do servidor); o efeito roda de novo com o valor real
    if (consent === null) return;
    if (pathname.startsWith('/admin')) {
      lastPath.current = null; // voltar do painel para o site conta como página nova
      return;
    }

    const isNewPage = lastPath.current !== pathname;
    // Sem página nova, só reenvia quando o visitante acabou de aceitar (acrescenta a geo)
    if (!isNewPage && consent !== 'accepted') return;
    lastPath.current = pathname;

    const sessionId = getSessionId();
    if (!sessionId) return;

    const body: TrackPageViewInput = {
      sessionId,
      path: pathname,
      source: readSource(),
      referrer: document.referrer,
      consent: consent === 'accepted',
      countHit: isNewPage,
    };
    fetch('/api/track', {
      method: 'POST',
      keepalive: true,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).catch(() => {
      // Tracking nunca incomoda o visitante
    });
  }, [pathname, consent]);

  return null;
}
