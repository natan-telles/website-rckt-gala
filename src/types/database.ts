// Tipos espelhando supabase/schema.sql

/** A que evento(s) um ingresso dá acesso */
export type TicketAccess = 'gala' | 'day' | 'both';
/** paid = comprado no site; courtesy/volunteer = emitido pelo admin sem pagamento */
export type TicketKind = 'paid' | 'courtesy' | 'volunteer';
/** refunded = estorno/chargeback no gateway: ingressos cancelados */
export type OrderStatus = 'pending' | 'paid' | 'expired' | 'cancelled' | 'duplicate' | 'refunded';
export type TicketStatus = 'issued' | 'cancelled';
/** Evento sendo validado na portaria */
export type EventKey = 'gala' | 'day';
export type PaymentMethod = 'pix' | 'card';

export interface TicketProduct {
  id: string;
  created_at: string;
  slug: string;
  name: string;
  description: string | null;
  price_cents: number;
  /** Ingressos (pessoas) que uma compra gera — 3 na promoção */
  quantity: number;
  access: TicketAccess;
  badge: string | null;
  compare_price_cents: number | null;
  /** Preço no cartão (taxa embutida). null = não aceita cartão */
  card_price_cents: number | null;
  sort_order: number;
  is_active: boolean;
  capacity: number | null;
  sales_end_at: string | null;
}

export interface Order {
  id: string;
  created_at: string;
  product_id: string | null;
  buyer_name: string;
  buyer_phone: string | null;
  buyer_email: string | null;
  age: number | null;
  instagram: string | null;
  source: string;
  attendee_names: string[];
  quantity: number;
  access: TicketAccess;
  kind: TicketKind;
  amount_cents: number;
  payment_method: PaymentMethod;
  status: OrderStatus;
  reserved_until: string | null;
  provider: string | null;
  checkout_url: string | null;
  pix_code: string | null;
  provider_ref: string | null;
  transaction_id: string | null;
  paid_amount_cents: number | null;
  capture_method: string | null;
  receipt_url: string | null;
  paid_at: string | null;
  /** Última consulta ao gateway feita pelo polling (limita chamadas ao Mercado Pago) */
  gateway_checked_at: string | null;
  refunded_at: string | null;
  notes: string | null;
}

export interface Ticket {
  id: string;
  created_at: string;
  order_id: string;
  attendee_name: string;
  ticket_code: string;
  access: TicketAccess;
  kind: TicketKind;
  status: TicketStatus;
  note: string | null;
  checkin_gala_at: string | null;
  checkin_day_at: string | null;
}

/** Ingresso como aparece para o comprador (sem ids internos) */
export interface PublicTicket {
  attendee_name: string;
  ticket_code: string;
  access: TicketAccess;
}

/** Produto como o site público vê (sem capacidade nem vendas) */
export interface PublicProduct {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  price_cents: number;
  quantity: number;
  access: TicketAccess;
  badge: string | null;
  compare_price_cents: number | null;
  card_price_cents: number | null;
  available: boolean;
}

// ------------------------------------------------------------------------------
// Premiação (Troféu Rocket): categorias, indicados e votos
// ------------------------------------------------------------------------------

/** online = votada no site; live = decidida na festa (nunca aceita voto) */
export type AwardCategoryKind = 'online' | 'live';

export interface AwardCategory {
  id: string;
  created_at: string;
  slug: string;
  name: string;
  description: string | null;
  /** Agrupa pares masculino/feminino na tela ("Melhor Ator / Atriz") */
  group_label: string | null;
  kind: AwardCategoryKind;
  sort_order: number;
  is_active: boolean;
  /** null = sem data limite (fecha só com is_active = false) */
  voting_closes_at: string | null;
}

export interface AwardNominee {
  id: string;
  created_at: string;
  category_id: string;
  name: string;
  subtitle: string | null;
  image_url: string | null;
  sort_order: number;
  is_active: boolean;
}

export interface AwardVote {
  id: string;
  created_at: string;
  category_id: string;
  nominee_id: string;
  voter_name: string;
  /** Só dígitos: chave de unicidade por categoria */
  voter_phone: string;
  voter_email: string;
  ip: string | null;
}

/** Indicado como o votante vê (sem ordem nem status) */
export interface PublicAwardNominee {
  id: string;
  name: string;
  subtitle: string | null;
  image_url: string | null;
}

/** Categoria aberta a voto como o site público vê (nunca traz contagem) */
export interface PublicAwardCategory {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  group_label: string | null;
  voting_closes_at: string | null;
  nominees: PublicAwardNominee[];
}

export interface CastVoteInput {
  voterName: string;
  phone: string;
  email: string;
  votes: Array<{ categoryId: string; nomineeId: string }>;
}

/** Resultado da função SQL cast_vote (listas = ids de categoria) */
export type CastVoteStatus = 'recorded' | 'already_voted' | 'rejected' | 'invalid';
export interface CastVoteResult {
  success: boolean;
  status: CastVoteStatus;
  error?: string | null;
  recorded: string[];
  already_voted: string[];
  rejected: string[];
}

/** Apuração (função SQL award_results): só o painel vê */
export interface AwardResults {
  categories: Array<{
    id: string;
    slug: string;
    name: string;
    groupLabel: string | null;
    kind: AwardCategoryKind;
    isActive: boolean;
    votingClosesAt: string | null;
    open: boolean;
    total: number;
    nominees: Array<{ id: string; name: string; subtitle: string | null; isActive: boolean; votes: number }>;
  }>;
  audit: {
    voters: number;
    votes: number;
    /** Votantes cujo telefone ou e-mail aparece em pedido pago (informativo) */
    verified: number;
    emailsWithManyPhones: Array<{ email: string; phones: number }>;
    topIps: Array<{ ip: string; voters: number; votes: number }>;
  };
  generatedAt: string;
}

export interface CheckoutInput {
  productId: string;
  buyerName: string;
  phone: string;
  email: string;
  attendeeNames: string[];
  age?: number | null;
  instagram?: string | null;
  source?: string;
  paymentMethod?: PaymentMethod;
}
