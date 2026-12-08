'use client';

import { useState } from 'react';

/**
 * Copia um texto para a área de transferência e lembra o último copiado por `resetMs`,
 * para o botão mostrar "Copiado". O estado só muda dentro do handler (nunca em efeito).
 */
export function useCopy(resetMs = 2000) {
  const [copied, setCopied] = useState<string | null>(null);

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(text);
      setTimeout(() => setCopied((current) => (current === text ? null : current)), resetMs);
    } catch {
      // Sem permissão de clipboard: o texto continua visível para copiar à mão
    }
  };

  return { copied, copy };
}
