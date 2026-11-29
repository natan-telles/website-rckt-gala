import type { EventKey, TicketAccess } from '@/types/database';

// ==============================================================================
// Dados do evento compartilhados entre site, e-mails, PDF e admin.
// Ajuste aqui quando os pontos "a confirmar" do briefing forem fechados.
// ==============================================================================

export const BRAND = {
  name: 'Rocket Gala',
  edition: "26'",
  /** Como aparece em títulos: ROCKET GALA 26' */
  title: "ROCKET GALA 26'",
  organizer: 'Rocket · Lagoinha São José dos Campos',
  instagram: '@rocketsjc',
  instagramUrl: 'https://instagram.com/rocketsjc',
  /** WhatsApp para dúvidas (só dígitos com DDI). Vazio = esconde o botão. */
  whatsapp: '',
  tagline: 'A night to remember.',
};

export const GALA = {
  key: 'gala' as EventKey,
  name: 'Rocket Gala',
  /** Início oficial (horário de Brasília) */
  startsAt: '2026-12-18T19:30:00-03:00',
  dateLabel: '18 DE DEZEMBRO',
  dateShort: '18/12',
  weekday: 'SEXTA-FEIRA',
  timeLabel: '19H30',
  venue: 'Lagoinha SJC',
  address: 'Av. Gen. Motors, 1159 - Ronda',
  city: 'São José dos Campos - SP',
  dressCode: 'GALA',
  includes: 'Jantar incluso',
  attractions: 'Premiação com troféus, louvor, pista de dança e o mistério do Troféu Rocket',
};

export const DAY = {
  key: 'day' as EventKey,
  name: 'Rocket Day',
  startsAt: '2026-12-05T14:00:00-03:00',
  dateLabel: '5 DE DEZEMBRO',
  dateShort: '05/12',
  weekday: 'SÁBADO',
  timeLabel: '14H ÀS 23H',
  endsAt: '2026-12-05T23:00:00-03:00',
  venue: 'Lagoinha SJC',
  address: 'Av. Gen. Motors, 1159 - Ronda',
  city: 'São José dos Campos - SP',
  includes: 'Café da tarde e jantar inclusos',
  attractions: 'Tarde de jogos, momentos de comunhão e louvor',
};

/** Idade mínima: deixe null até a organização confirmar */
export const MIN_AGE: number | null = null;
export const MAX_AGE = 99;

/** Minutos que o Pix fica válido (mínimo aceito pelo Mercado Pago: 30) */
export const RESERVATION_MINUTES = 30;

/** Cartão: parcelas máximas (juros por conta do comprador, direto no Mercado Pago) */
export const CARD_MAX_INSTALLMENTS = 2;

/**
 * Como o ingresso se apresenta (e-mail, PDF, assunto) conforme o acesso.
 * Evita que um ingresso só do Rocket Day pareça ser da Gala.
 */
export function ticketBranding(access: TicketAccess) {
  if (access === 'day') {
    return {
      title: 'ROCKET DAY',
      name: DAY.name,
      dateShort: DAY.dateShort,
      tagline: 'Jogos, comunhão e louvor.',
      seatLine: 'Sua vaga no Rocket Day está garantida',
      closing: 'Nos vemos nos jogos',
    };
  }
  if (access === 'both') {
    return {
      title: "ROCKET GALA 26' + ROCKET DAY",
      name: `${GALA.name} + ${DAY.name}`,
      dateShort: `${DAY.dateShort} e ${GALA.dateShort}`,
      tagline: 'Duas datas, uma temporada.',
      seatLine: 'Sua cadeira na plateia e sua vaga nos jogos estão reservadas',
      closing: 'Nos vemos nas duas datas',
    };
  }
  return {
    title: BRAND.title,
    name: GALA.name,
    dateShort: GALA.dateShort,
    tagline: BRAND.tagline,
    seatLine: 'Sua cadeira na plateia está reservada',
    closing: 'Nos vemos no tapete vermelho',
  };
}

export const PAYMENT_METHOD_LABELS = {
  pix: { label: 'Pix', short: 'PIX' },
  card: { label: 'Cartão de crédito', short: 'CARTÃO' },
} as const;

export const ACCESS_LABELS: Record<TicketAccess, { label: string; short: string; events: string }> = {
  gala: { label: 'Rocket Gala', short: 'GALA', events: `Rocket Gala · ${GALA.dateShort}` },
  day: { label: 'Rocket Day', short: 'DAY', events: `Rocket Day · ${DAY.dateShort}` },
  both: { label: 'Gala + Day', short: 'GALA + DAY', events: `Rocket Gala · ${GALA.dateShort} e Rocket Day · ${DAY.dateShort}` },
};

export const EVENT_LABELS: Record<EventKey, { name: string; date: string }> = {
  gala: { name: GALA.name, date: GALA.dateShort },
  day: { name: DAY.name, date: DAY.dateShort },
};

export function accessIncludes(access: TicketAccess, event: EventKey) {
  return access === 'both' || access === event;
}
