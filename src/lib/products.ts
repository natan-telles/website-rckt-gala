import type { PublicProduct, TicketProduct } from '@/types/database';
import { createAdminClient } from '@/lib/supabase/admin';
import { isSupabaseConfigured } from '@/lib/payments';
import { expireStaleOrders } from '@/lib/payments/service';

// ==============================================================================
// Catálogo de ingressos. A fonte da verdade é a tabela ticket_products (editável
// em /admin/products). Sem Supabase configurado (dev local), usa este catálogo
// fixo, igual ao briefing, para a landing e o checkout funcionarem.
// ==============================================================================

export const FALLBACK_PRODUCTS: PublicProduct[] = [
  {
    id: '00000000-0000-4000-8000-000000000001',
    slug: 'gala',
    name: 'Rocket Gala',
    description: 'Entrada na Rocket Gala (18/12) com jantar',
    price_cents: 8990,
    card_price_cents: 9490,
    quantity: 1,
    access: 'gala',
    badge: null,
    compare_price_cents: null,
    available: true,
  },
  {
    id: '00000000-0000-4000-8000-000000000002',
    slug: 'combo',
    name: 'Combo Rocket Gala + Rocket Day',
    description: 'Jantar de gala (18/12) + tarde de jogos com lanche e jantar (05/12)',
    price_cents: 10000,
    card_price_cents: 10590,
    quantity: 1,
    access: 'both',
    badge: 'MAIS VANTAJOSO',
    compare_price_cents: 11980,
    available: true,
  },
  {
    id: '00000000-0000-4000-8000-000000000003',
    slug: 'day',
    name: 'Rocket Day',
    description: 'Tarde de jogos, comunhão e louvor (05/12, 14h às 23h) · café da tarde e jantar inclusos',
    price_cents: 2990,
    card_price_cents: 3190,
    quantity: 1,
    access: 'day',
    badge: null,
    compare_price_cents: null,
    available: true,
  },
  {
    id: '00000000-0000-4000-8000-000000000004',
    slug: 'gala_x3',
    name: 'Promoção 3 ingressos Rocket Gala',
    description: '3 entradas na Rocket Gala (18/12) com jantar',
    price_cents: 22500,
    card_price_cents: 23690,
    quantity: 3,
    access: 'gala',
    badge: 'VENHA COM A GALERA',
    compare_price_cents: 26970,
    available: true,
  },
];

export function toPublicProduct(p: TicketProduct, available: boolean): PublicProduct {
  return {
    id: p.id,
    slug: p.slug,
    name: p.name,
    description: p.description,
    price_cents: p.price_cents,
    quantity: p.quantity,
    access: p.access,
    badge: p.badge,
    compare_price_cents: p.compare_price_cents,
    card_price_cents: p.card_price_cents,
    available,
  };
}

/** Produtos ativos, na ordem do painel, com disponibilidade calculada no banco */
export async function listPublicProducts(): Promise<PublicProduct[]> {
  if (!isSupabaseConfigured()) return FALLBACK_PRODUCTS;

  const supabase = createAdminClient();
  // Reservas vencidas liberam vaga antes de calcular a disponibilidade
  await expireStaleOrders();
  const { data, error } = await supabase
    .from('ticket_products')
    .select('*')
    .eq('is_active', true)
    .order('sort_order', { ascending: true })
    .returns<TicketProduct[]>();
  if (error) throw new Error(error.message);

  const products = data ?? [];
  const now = Date.now();
  const taken = await Promise.all(
    products.map(async (p) => {
      if (p.capacity === null) return 0;
      const { data: count } = await supabase.rpc('product_tickets_taken', { p_product_id: p.id });
      return Number(count ?? 0);
    })
  );

  return products.map((p, i) => {
    const closed = p.sales_end_at ? Date.parse(p.sales_end_at) <= now : false;
    const soldOut = p.capacity !== null && p.capacity - taken[i] < p.quantity;
    return toPublicProduct(p, !closed && !soldOut);
  });
}

/** Economia em relação ao preço "de" (null quando não há comparação) */
export function savingsCents(p: Pick<PublicProduct, 'price_cents' | 'compare_price_cents'>) {
  if (!p.compare_price_cents || p.compare_price_cents <= p.price_cents) return null;
  return p.compare_price_cents - p.price_cents;
}
