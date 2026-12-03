import type { AwardCategory } from '@/types/database';

// Espelho em TS de award_category_is_open (SQL) para filtrar listagens.
// A verdade na hora do voto continua sendo a função SQL dentro de cast_vote.
export function isAwardCategoryOpen(c: Pick<AwardCategory, 'kind' | 'is_active' | 'voting_closes_at'>, now = Date.now()) {
  return c.kind === 'online' && c.is_active && (!c.voting_closes_at || Date.parse(c.voting_closes_at) > now);
}

/** Estado geral da votação pública */
export type VotingState = 'open' | 'not_started' | 'closed';

/** Data/hora de encerramento em pt-BR (ex.: "14/12 às 23:59") */
export function formatClosesAt(iso: string) {
  const d = new Date(iso);
  return `${d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} às ${d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
}
