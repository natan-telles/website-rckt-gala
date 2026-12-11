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
  /** Cupom usado (null se nenhum, ou se o cupom foi excluído depois) */
  coupon_id: string | null;
  /** Código do cupom no momento da compra (snapshot de auditoria) */
  coupon_code: string | null;
  /** Quanto o cupom abateu; amount_cents já vem com o desconto */
  discount_cents: number;
}

/** Cupom de desconto percentual (editável em /admin/products) */
export interface Coupon {
  id: string;
  created_at: string;
  /** Sempre em maiúsculas (A-Z, 0-9, _ e -): casa sem diferenciar caixa */
  code: string;
  percent_off: number;
  is_active: boolean;
  /** null = vale para qualquer ingresso; senão só para produtos com este acesso */
  applies_to_access: TicketAccess | null;
  expires_at: string | null;
  /** null = sem limite de usos */
  max_uses: number | null;
  /** true = só vale com o e-mail de quem comprou o Rocket Day (pedido pago, acesso day ou both) */
  requires_day_buyer: boolean;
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
  /** Aceita "Outra pessoa" (nome livre) na cédula; só vale para kind = 'online' */
  allow_write_in: boolean;
  /** Pessoas escolhidas por voto: 1 (padrão) ou 2 (categorias de dupla) */
  pick_count: 1 | 2;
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
  /** null = voto em nome livre (write_in_*) */
  nominee_id: string | null;
  /** Só em voto de dupla: o outro indicado do par (sempre maior que nominee_id) */
  nominee2_id: string | null;
  voter_name: string;
  /** Só dígitos: chave de unicidade por categoria */
  voter_phone: string;
  voter_email: string;
  ip: string | null;
  /** Nome livre como o votante digitou */
  write_in_name: string | null;
  /** award_normalize_name(write_in_name): agrupa grafias */
  write_in_key: string | null;
  /** @ opcional, sem @ e minúsculo */
  write_in_instagram: string | null;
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
  allow_write_in: boolean;
  pick_count: 1 | 2;
  nominees: PublicAwardNominee[];
}

/**
 * Item da cédula: indicado cadastrado (nomineeId), dupla (nomineeIds, só em categoria com pick_count = 2)
 * ou nome livre (writeIn + @ opcional)
 */
export interface BallotVote {
  categoryId: string;
  nomineeId?: string;
  nomineeIds?: [string, string];
  writeIn?: string;
  writeInInstagram?: string | null;
}

export interface CastVoteInput {
  voterName: string;
  phone: string;
  email: string;
  votes: BallotVote[];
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
    allowWriteIn: boolean;
    pickCount: 1 | 2;
    total: number;
    /** Em categoria de dupla, votes = participações em pares da pessoa */
    nominees: Array<{ id: string; name: string; subtitle: string | null; isActive: boolean; votes: number }>;
    /** Ranking dos pares (só pickCount = 2); b null = voto avulso anterior à dupla */
    pairs: Array<{ a: { id: string; name: string }; b: { id: string; name: string } | null; votes: number }>;
    /** Votos em nome livre ainda não promovidos a indicado */
    writeInVotes: number;
    /** Nomes livres agrupados pela chave normalizada (name = grafia mais frequente) */
    writeIns: Array<{ key: string; name: string; votes: number; instagrams: string[] }>;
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

/** Resultado da função SQL award_promote_write_in */
export interface PromoteWriteInResult {
  success: boolean;
  error?: string | null;
  nomineeId?: string;
  /** true = indicado criado agora; false = reaproveitou um existente */
  created?: boolean;
  /** Votos movidos do nome livre para o indicado */
  moved?: number;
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
  /** Código do cupom; o servidor recalcula o preço (o valor nunca vem do cliente) */
  couponCode?: string | null;
}

// ------------------------------------------------------------------------------
// Acessos: contagem própria de visitas (sem IP, sem user agent)
// ------------------------------------------------------------------------------

/** Espelha rckt_gala.page_views: uma linha por sessão × página × dia */
export interface PageView {
  id: string;
  day: string;
  created_at: string;
  last_seen_at: string;
  session_id: string;
  path: string;
  hits: number;
  source: string;
  referrer_host: string | null;
  country: string | null;
  region: string | null;
  city: string | null;
}

/** Corpo do POST /api/track, montado no browser pelo PageViewTracker */
export interface TrackPageViewInput {
  sessionId: string;
  path: string;
  source?: string;
  referrer?: string;
  /** true = aceitou cookies: o servidor acrescenta cidade/UF aproximadas dos headers da Vercel */
  consent: boolean;
  /** false quando o reenvio é só por mudança de consentimento (não conta página vista) */
  countHit?: boolean;
}

/** Resultado de analytics_traffic() */
export interface AnalyticsTraffic {
  totals: { views: number; visits: number; consented: number };
  byDay: Array<{ day: string; views: number; visits: number }>;
  byPath: Array<{ path: string; views: number; visits: number }>;
  bySource: Array<{ source: string; visits: number }>;
  byReferrer: Array<{ host: string; visits: number }>;
  byRegion: Array<{ region: string; visits: number }>;
  byCity: Array<{ city: string; region: string | null; visits: number }>;
  generatedAt: string;
}
