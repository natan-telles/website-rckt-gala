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

/**
 * Premiação (Troféu Rocket): textos da votação online em /votar.
 * A data de encerramento aqui é só para texto; a regra real fica em
 * award_categories.voting_closes_at (editável em /admin/votacao).
 */
export const AWARDS = {
  title: 'Troféu Rocket',
  heading: 'Vote nos indicados.',
  subheading: 'Escolha quem merece o troféu em cada categoria. O voto é secreto, vale uma vez e não pode ser alterado.',
  /** Usado só quando a API não informa o prazo (a data real vem de award_categories) */
  closesLabel: '14 DE DEZEMBRO',
  closesShort: '14/12',
  instructions: 'Informe seu nome, WhatsApp e e-mail e escolha um indicado por categoria. Pode pular as que preferir não votar.',
  consent: 'Seus dados servem só para garantir um voto por pessoa e são apagados depois da Gala.',
  reveal: `Os vencedores serão revelados na ${GALA.name} (${GALA.dateShort}).`,
  closedTitle: 'Votação encerrada',
  closedMessage: 'A votação online já terminou.',
  notStartedTitle: 'Em breve',
  notStartedMessage: 'Os indicados estão sendo preparados. Volte em breve para votar.',
  liveLabel: 'Decididas na festa',
  liveDescription: 'Estas categorias não têm votação online: são reveladas durante a Gala.',
  thanks: 'Voto registrado. Nos vemos na premiação.',
  alreadyVoted: 'Este WhatsApp já votou. Cada pessoa vota uma vez só.',
  /** Função: (n) => frase sobre categorias que fecharam antes de o voto chegar */
  rejectedNote: (n: number) => `${n} ${n === 1 ? 'categoria não foi contada (encerrada ou indicado indisponível); recarregue e tente de novo' : 'categorias não foram contadas (encerradas ou indicado indisponível); recarregue e tente de novo'}.`,
  closingLine: 'Nos vemos na premiação.',
  reviewWarning: 'Depois de confirmar não dá para mudar.',
  noChoice: 'Você não escolheu nenhum indicado.',
  /** Voto em nome livre ("Outra pessoa"), quando a categoria aceita */
  writeInLabel: 'Outra pessoa',
  writeInHint: 'Não achou quem procurava? Escreva o nome.',
  writeInNamePlaceholder: 'Nome completo de quem você indica',
  writeInInstagramPlaceholder: '@instagram (opcional)',
  writeInTag: 'outra pessoa',
  /** Categoria de dupla: o votante escolhe duas pessoas */
  pairHint: 'Escolha duas pessoas para formar a dupla.',
  /** Função: (n) => contador da dupla ("1 de 2 escolhidos") */
  pairCounter: (n: number) => `${n} de 2 escolhidos`,
  pairJoin: ' + ',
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

/**
 * Cupom de desconto: textos do banner da landing, da mensagem de WhatsApp e do e-mail de envio unitário
 * (/admin/products). Código e percentual são dados (editáveis no painel), por isso chegam como argumento.
 */
export const COUPON = {
  /** Banner da landing (?cupom=): o código da URL ainda não foi conferido, então não diz que está "ativo" */
  bannerTitle: (code: string) => `Cupom ${code} recebido`,
  bannerHint: 'O desconto é conferido ao escolher o ingresso, nos ingressos que o cupom cobre.',
  /** Mensagem pronta para colar no WhatsApp; `url` já leva ?cupom= e utm_source=whatsapp */
  whatsappMessage: (code: string, percentOff: number, url: string, requiresDayBuyer = false) =>
    `Oi! Separei ${percentOff}% de desconto para você na ${GALA.name} (${GALA.dateShort}). Use o cupom ${code} na hora de pagar ou entre direto por este link: ${url}` +
    (requiresDayBuyer ? ` O cupom é exclusivo para quem comprou o ${DAY.name}: use o mesmo e-mail da compra.` : ''),
  /** Aviso curto do banner: o banner não consulta o servidor, então o texto é genérico */
  bannerDayHint: `Se o cupom for exclusivo, use no pagamento o e-mail da compra do ${DAY.name}.`,
  emailDayOnly: `Cupom exclusivo para quem comprou o ${DAY.name}: use o mesmo e-mail da compra no pagamento.`,
  emailSubject: (percentOff: number) => `✨ Seu cupom de ${percentOff}% de desconto · ${BRAND.title}`,
  emailScript: 'Um presente para você',
  emailIntro: (percentOff: number) => `Você ganhou ${percentOff}% de desconto nos ingressos. Use o cupom abaixo na hora de pagar.`,
  emailCodeLabel: 'Seu cupom',
  emailButton: 'Usar meu cupom',
  /** Escopo do cupom (null = vale para qualquer ingresso) */
  emailScope: (access: TicketAccess | null) =>
    access ? `Vale para os ingressos de ${ACCESS_LABELS[access].label}, no Pix e no cartão.` : 'Vale para todos os ingressos, no Pix e no cartão.',
  emailExpires: (dateLabel: string) => `Válido até ${dateLabel}.`,
  /** E-mail não copia texto sozinho: se o botão não abrir, o código é digitado no pagamento */
  emailFallback: 'Se o botão não abrir, digite o código acima no campo "Tem um cupom?" do pagamento.',
};
