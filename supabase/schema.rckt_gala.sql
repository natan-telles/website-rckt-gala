-- ==============================================================================
-- ROCKET GALA 26' // VARIANTE: TUDO DENTRO DO SCHEMA "rckt_gala"
-- Use esta versão quando quiser aproveitar o MESMO projeto Supabase do Baile da
-- Lagoa sem misturar as tabelas (o Baile fica no public, a Gala no rckt_gala).
--
-- Depois de rodar:
--   1. Supabase > Project Settings > Data API > "Exposed schemas": adicione rckt_gala
--   2. No .env.local do site: SUPABASE_SCHEMA=rckt_gala
-- ==============================================================================
CREATE SCHEMA IF NOT EXISTS rckt_gala;
GRANT USAGE ON SCHEMA rckt_gala TO postgres, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA rckt_gala GRANT ALL ON TABLES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA rckt_gala GRANT ALL ON SEQUENCES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA rckt_gala GRANT EXECUTE ON FUNCTIONS TO service_role;

-- ==============================================================================
-- ROCKET GALA 26' // SUPABASE DATABASE SCHEMA
-- Loja de ingressos (Rocket Gala 18/12 + Rocket Day 05/12), Pix e portaria
--
-- Modelo:
--   ticket_products  → o que está à venda (Gala, Combo, Day, Promo 3 ingressos)
--   orders           → cada compra (comprador + produto + pagamento)
--   coupons          → cupons de desconto (percentual); create_order aplica o desconto
--   tickets          → um ingresso POR PESSOA (a promo de 3 gera 3 tickets)
--   notification_logs→ auditoria de e-mails
--   award_*          → premiação: categorias, indicados e votos (um por WhatsApp por categoria)
--
-- Rode este arquivo inteiro no SQL Editor do Supabase. Ele é idempotente.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. PRODUTOS (o que o site vende)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rckt_gala.ticket_products (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    slug TEXT NOT NULL UNIQUE,                     -- gala | combo | day | gala_x3
    name TEXT NOT NULL,                            -- "Rocket Gala"
    description TEXT,                              -- "Entrada na Rocket Gala (18/12) com jantar"
    price_cents INTEGER NOT NULL CHECK (price_cents > 0),
    -- Quantos ingressos (pessoas) uma compra deste produto gera
    quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 1),
    -- A que evento(s) cada ingresso dá acesso
    access TEXT NOT NULL CHECK (access IN ('gala', 'day', 'both')),
    -- Selo dourado opcional ("MAIS VANTAJOSO", "VENHA COM A GALERA")
    badge TEXT,
    -- Preço "de" (somatório separado) para mostrar a economia
    compare_price_cents INTEGER CHECK (compare_price_cents IS NULL OR compare_price_cents > 0),
    -- Preço no cartão (taxa do gateway embutida). NULL = este ingresso não aceita cartão
    card_price_cents INTEGER CHECK (card_price_cents IS NULL OR card_price_cents > 0),
    sort_order INTEGER NOT NULL DEFAULT 0,
    is_active BOOLEAN NOT NULL DEFAULT true,
    -- NULL = sem limite. Conta INGRESSOS (quantity × pedidos), não pedidos.
    capacity INTEGER CHECK (capacity IS NULL OR capacity >= 0),
    -- NULL = vende até o evento. Serve para "lote" com data limite.
    sales_end_at TIMESTAMP WITH TIME ZONE
);

-- ------------------------------------------------------------------------------
-- 2. PEDIDOS (uma compra)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rckt_gala.orders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),         -- vai ao gateway como external_reference
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    product_id UUID REFERENCES rckt_gala.ticket_products(id),  -- NULL só em cortesia/voluntário
    -- Comprador
    buyer_name TEXT NOT NULL,
    buyer_phone TEXT,                                       -- só dígitos
    buyer_email TEXT,                                       -- minúsculo
    age INTEGER,
    instagram TEXT,
    source TEXT NOT NULL DEFAULT 'direct',
    -- Nomes de quem vai entrar (1 nome, ou 3 na promoção)
    attendee_names TEXT[] NOT NULL DEFAULT '{}',
    quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 1),
    access TEXT NOT NULL CHECK (access IN ('gala', 'day', 'both')),
    -- paid = comprou; courtesy/volunteer = emitido pelo admin sem pagamento
    kind TEXT NOT NULL DEFAULT 'paid' CHECK (kind IN ('paid', 'courtesy', 'volunteer')),
    -- Pagamento
    amount_cents INTEGER NOT NULL DEFAULT 0 CHECK (amount_cents >= 0),
    payment_method TEXT NOT NULL DEFAULT 'pix' CHECK (payment_method IN ('pix', 'card')),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'expired', 'cancelled', 'duplicate', 'refunded')),
    reserved_until TIMESTAMP WITH TIME ZONE,
    provider TEXT,                     -- mercadopago | infinitepay | manual | admin
    checkout_url TEXT,
    pix_code TEXT,
    provider_ref TEXT,
    transaction_id TEXT UNIQUE,
    paid_amount_cents INTEGER,
    capture_method TEXT,
    receipt_url TEXT,
    paid_at TIMESTAMP WITH TIME ZONE,
    -- Última consulta ao gateway feita pelo polling (limita chamadas ao Mercado Pago)
    gateway_checked_at TIMESTAMP WITH TIME ZONE,
    refunded_at TIMESTAMP WITH TIME ZONE,
    notes TEXT
);

ALTER TABLE rckt_gala.orders ADD COLUMN IF NOT EXISTS gateway_checked_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE rckt_gala.orders ADD COLUMN IF NOT EXISTS refunded_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE rckt_gala.orders DROP CONSTRAINT IF EXISTS orders_status_check;
ALTER TABLE rckt_gala.orders
    ADD CONSTRAINT orders_status_check CHECK (status IN ('pending', 'paid', 'expired', 'cancelled', 'duplicate', 'refunded'));

CREATE INDEX IF NOT EXISTS idx_orders_status ON rckt_gala.orders (status);
CREATE INDEX IF NOT EXISTS idx_orders_product ON rckt_gala.orders (product_id, status);
CREATE INDEX IF NOT EXISTS idx_orders_email ON rckt_gala.orders (buyer_email);
CREATE INDEX IF NOT EXISTS idx_orders_phone ON rckt_gala.orders (buyer_phone);
CREATE INDEX IF NOT EXISTS idx_orders_created ON rckt_gala.orders (created_at DESC);

-- ------------------------------------------------------------------------------
-- 2b. CUPONS DE DESCONTO (percentual, editáveis em /admin/products)
--     orders.amount_cents guarda o valor JÁ com desconto: é ele que vai ao gateway.
--     Usos = pedidos pagos + pendentes com reserva viva (ver coupon_uses); não há tabela de resgates.
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rckt_gala.coupons (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    -- Sempre em MAIÚSCULAS (A-Z, 0-9, _ e -): casa sem diferenciar caixa, sem precisar de citext
    code TEXT NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9_-]{3,40}$'),
    percent_off INTEGER NOT NULL CHECK (percent_off BETWEEN 1 AND 90),
    is_active BOOLEAN NOT NULL DEFAULT true,
    -- NULL = vale para qualquer ingresso; senão só para produtos com este acesso (ticket_products.access)
    applies_to_access TEXT CHECK (applies_to_access IS NULL OR applies_to_access IN ('gala', 'day', 'both')),
    -- NULL = sem validade
    expires_at TIMESTAMP WITH TIME ZONE,
    -- NULL = sem limite de usos
    max_uses INTEGER CHECK (max_uses IS NULL OR max_uses >= 1),
    -- true = só quem já comprou o Rocket Day (pedido pago com o mesmo e-mail; o combo conta). Ver coupon_check.
    requires_day_buyer BOOLEAN NOT NULL DEFAULT false
);

-- Cupom usado no pedido (coupon_code é o snapshot de auditoria: sobrevive a renomear/excluir o cupom)
ALTER TABLE rckt_gala.orders ADD COLUMN IF NOT EXISTS coupon_id UUID REFERENCES rckt_gala.coupons(id) ON DELETE SET NULL;
ALTER TABLE rckt_gala.orders ADD COLUMN IF NOT EXISTS coupon_code TEXT;
ALTER TABLE rckt_gala.orders ADD COLUMN IF NOT EXISTS discount_cents INTEGER NOT NULL DEFAULT 0 CHECK (discount_cents >= 0);
CREATE INDEX IF NOT EXISTS idx_orders_coupon ON rckt_gala.orders (coupon_id) WHERE coupon_id IS NOT NULL;

-- ------------------------------------------------------------------------------
-- 3. INGRESSOS (um por pessoa; é o QR Code que a portaria lê)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rckt_gala.tickets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    order_id UUID NOT NULL REFERENCES rckt_gala.orders(id) ON DELETE CASCADE,
    attendee_name TEXT NOT NULL,
    ticket_code TEXT NOT NULL UNIQUE,               -- RG-XXXXXXXX / RG-C-XXXXXX / RG-V-XXXXXX
    access TEXT NOT NULL CHECK (access IN ('gala', 'day', 'both')),
    kind TEXT NOT NULL DEFAULT 'paid' CHECK (kind IN ('paid', 'courtesy', 'volunteer')),
    status TEXT NOT NULL DEFAULT 'issued' CHECK (status IN ('issued', 'cancelled')),
    note TEXT,
    -- Dois eventos, dois check-ins independentes
    checkin_gala_at TIMESTAMP WITH TIME ZONE,
    checkin_day_at TIMESTAMP WITH TIME ZONE
);

CREATE INDEX IF NOT EXISTS idx_tickets_order ON rckt_gala.tickets (order_id);
CREATE INDEX IF NOT EXISTS idx_tickets_code ON rckt_gala.tickets (ticket_code);

-- ------------------------------------------------------------------------------
-- 4. LOGS DE NOTIFICAÇÃO (e-mails, cota do Resend, PDFs)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rckt_gala.notification_logs (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    level TEXT NOT NULL CHECK (level IN ('info', 'warn', 'error')),
    kind TEXT NOT NULL,                 -- ticket | test | usage | order | checkin | coupon
    message TEXT NOT NULL,
    email TEXT,
    order_id UUID REFERENCES rckt_gala.orders(id) ON DELETE SET NULL,
    error_code TEXT,
    meta JSONB
);

CREATE INDEX IF NOT EXISTS idx_notification_logs_created_at ON rckt_gala.notification_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notification_logs_level ON rckt_gala.notification_logs (level);

-- ------------------------------------------------------------------------------
-- 4c. ACESSOS (contagem própria de visitas do site, sem IP e sem user agent)
--     Uma linha por sessão × página × dia. Cidade/UF só entram com consentimento
--     de cookies (headers de geo da Vercel); o id da sessão é aleatório (sessionStorage).
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rckt_gala.page_views (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    day DATE NOT NULL DEFAULT (now() AT TIME ZONE 'America/Sao_Paulo')::date,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    last_seen_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    session_id UUID NOT NULL,              -- rg_sid do browser, nunca IP
    path TEXT NOT NULL,                    -- sem query; /pedido/<uuid> vira /pedido/:id
    hits INTEGER NOT NULL DEFAULT 1,       -- páginas vistas (visitas = sessões distintas)
    source TEXT NOT NULL DEFAULT 'direct', -- ?src= / utm_source, mesmo critério de orders.source
    referrer_host TEXT,                    -- só o host; o próprio site é descartado
    country TEXT,                          -- geo aproximada, só com consentimento
    region TEXT,                           -- UF (ISO 3166-2, ex.: SP)
    city TEXT,
    UNIQUE (session_id, path, day)
);

CREATE INDEX IF NOT EXISTS idx_page_views_day ON rckt_gala.page_views (day);

-- ------------------------------------------------------------------------------
-- 4b. PREMIAÇÃO (votação online do Troféu Rocket)
--     award_categories → cada troféu. kind=online recebe voto pelo site até
--                        voting_closes_at; kind=live é decidido na festa (só informativo).
--     award_nominees   → indicados de cada categoria (cadastrados pelo painel).
--     award_votes      → um voto por WhatsApp (só dígitos) por categoria. Não muda depois.
--     Votar não exige ingresso; cancelar/estornar um pedido não afeta o voto.
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rckt_gala.award_categories (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    slug TEXT NOT NULL UNIQUE,                     -- melhor_ator | melhor_atriz | melhor_hit ...
    name TEXT NOT NULL,                            -- "Melhor Ator"
    description TEXT,                              -- critério explicado ao votante
    -- Agrupa os pares masculino/feminino na tela ("Melhor Ator / Atriz")
    group_label TEXT,
    -- online = votada no site; live = decidida na festa (nunca aceita voto)
    kind TEXT NOT NULL DEFAULT 'online' CHECK (kind IN ('online', 'live')),
    sort_order INTEGER NOT NULL DEFAULT 0,
    is_active BOOLEAN NOT NULL DEFAULT true,
    -- NULL = sem data limite (fecha só com is_active = false)
    voting_closes_at TIMESTAMP WITH TIME ZONE,
    -- Aceita "Outra pessoa" (nome livre) na cédula; só vale para kind = 'online'
    allow_write_in BOOLEAN NOT NULL DEFAULT true,
    -- Quantas pessoas o votante escolhe por voto: 1 (padrão) ou 2 (categorias de dupla)
    pick_count INTEGER NOT NULL DEFAULT 1 CHECK (pick_count IN (1, 2))
);
ALTER TABLE rckt_gala.award_categories ADD COLUMN IF NOT EXISTS allow_write_in BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE rckt_gala.award_categories ADD COLUMN IF NOT EXISTS pick_count INTEGER NOT NULL DEFAULT 1 CHECK (pick_count IN (1, 2));

CREATE TABLE IF NOT EXISTS rckt_gala.award_nominees (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    category_id UUID NOT NULL REFERENCES rckt_gala.award_categories(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    subtitle TEXT,                                 -- "GC Centro", artista da música...
    image_url TEXT,                                -- foto opcional (public/img ou link externo)
    sort_order INTEGER NOT NULL DEFAULT 0,
    is_active BOOLEAN NOT NULL DEFAULT true
);

CREATE INDEX IF NOT EXISTS idx_award_nominees_category ON rckt_gala.award_nominees (category_id, sort_order);

-- Sem ON DELETE CASCADE: categoria/indicado com voto não pode ser excluído (desative).
-- Voto em indicado: nominee_id preenchido. Voto em nome livre ("Outra pessoa"): nominee_id NULL
-- e write_in_* preenchidos; o painel pode promover o nome a indicado (award_promote_write_in).
-- Voto em dupla (categoria com pick_count = 2): nominee_id e nominee2_id preenchidos, sempre em ordem
-- canônica (nominee2_id > nominee_id), então (A, B) e (B, A) são o mesmo par. Voto só com nominee_id
-- (anterior à dupla) continua válido.
CREATE TABLE IF NOT EXISTS rckt_gala.award_votes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    category_id UUID NOT NULL REFERENCES rckt_gala.award_categories(id),
    nominee_id UUID REFERENCES rckt_gala.award_nominees(id),
    nominee2_id UUID REFERENCES rckt_gala.award_nominees(id),
    voter_name TEXT NOT NULL,
    voter_phone TEXT NOT NULL,                     -- só dígitos: chave de unicidade por categoria
    voter_email TEXT NOT NULL,
    ip TEXT,                                       -- auditoria (vários votantes no mesmo IP)
    write_in_name TEXT,                            -- como o votante digitou
    write_in_key TEXT,                             -- award_normalize_name(write_in_name): agrupa grafias
    write_in_instagram TEXT,                       -- sem @, minúsculo, opcional
    UNIQUE (voter_phone, category_id),
    CONSTRAINT award_votes_target_check CHECK (
        (nominee2_id IS NULL AND (
            (nominee_id IS NOT NULL AND write_in_name IS NULL AND write_in_key IS NULL AND write_in_instagram IS NULL)
            OR (nominee_id IS NULL AND write_in_name IS NOT NULL AND write_in_key IS NOT NULL AND char_length(write_in_name) BETWEEN 3 AND 80)
        ))
        OR (nominee_id IS NOT NULL AND nominee2_id > nominee_id AND write_in_name IS NULL AND write_in_key IS NULL AND write_in_instagram IS NULL)
    )
);
ALTER TABLE rckt_gala.award_votes ALTER COLUMN nominee_id DROP NOT NULL;
ALTER TABLE rckt_gala.award_votes
    ADD COLUMN IF NOT EXISTS write_in_name TEXT,
    ADD COLUMN IF NOT EXISTS write_in_key TEXT,
    ADD COLUMN IF NOT EXISTS write_in_instagram TEXT;
ALTER TABLE rckt_gala.award_votes ADD COLUMN IF NOT EXISTS nominee2_id UUID REFERENCES rckt_gala.award_nominees(id);
ALTER TABLE rckt_gala.award_votes DROP CONSTRAINT IF EXISTS award_votes_target_check;
ALTER TABLE rckt_gala.award_votes ADD CONSTRAINT award_votes_target_check CHECK (
    (nominee2_id IS NULL AND (
        (nominee_id IS NOT NULL AND write_in_name IS NULL AND write_in_key IS NULL AND write_in_instagram IS NULL)
        OR (nominee_id IS NULL AND write_in_name IS NOT NULL AND write_in_key IS NOT NULL AND char_length(write_in_name) BETWEEN 3 AND 80)
    ))
    OR (nominee_id IS NOT NULL AND nominee2_id > nominee_id AND write_in_name IS NULL AND write_in_key IS NULL AND write_in_instagram IS NULL)
);

CREATE INDEX IF NOT EXISTS idx_award_votes_category_nominee ON rckt_gala.award_votes (category_id, nominee_id);
CREATE INDEX IF NOT EXISTS idx_award_votes_category_pair ON rckt_gala.award_votes (category_id, nominee_id, nominee2_id);
CREATE INDEX IF NOT EXISTS idx_award_votes_email ON rckt_gala.award_votes (voter_email);
CREATE INDEX IF NOT EXISTS idx_award_votes_ip ON rckt_gala.award_votes (ip);
CREATE INDEX IF NOT EXISTS idx_award_votes_write_in ON rckt_gala.award_votes (category_id, write_in_key) WHERE write_in_key IS NOT NULL;

-- ------------------------------------------------------------------------------
-- 5. RLS: nenhuma política pública. Todo acesso passa pelo backend (Service Role).
-- ------------------------------------------------------------------------------
ALTER TABLE rckt_gala.ticket_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE rckt_gala.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE rckt_gala.coupons ENABLE ROW LEVEL SECURITY;
ALTER TABLE rckt_gala.tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE rckt_gala.notification_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE rckt_gala.page_views ENABLE ROW LEVEL SECURITY;
ALTER TABLE rckt_gala.award_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE rckt_gala.award_nominees ENABLE ROW LEVEL SECURITY;
ALTER TABLE rckt_gala.award_votes ENABLE ROW LEVEL SECURITY;

-- ------------------------------------------------------------------------------
-- 6. DISPONIBILIDADE: ingressos ocupados por produto
--    (pedidos pagos + reservas ainda válidas) × quantity
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION rckt_gala.product_tickets_taken(p_product_id UUID)
RETURNS INTEGER
LANGUAGE sql
STABLE
SECURITY DEFINER
AS $$
    SELECT coalesce(sum(o.quantity), 0)::INTEGER
    FROM rckt_gala.orders o
    WHERE o.product_id = p_product_id
      AND (o.status = 'paid' OR (o.status = 'pending' AND o.reserved_until > now()));
$$;

-- Produto está à venda agora?
CREATE OR REPLACE FUNCTION rckt_gala.product_is_available(p rckt_gala.ticket_products)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
AS $$
    SELECT p.is_active
       AND (p.sales_end_at IS NULL OR p.sales_end_at > now())
       AND (p.capacity IS NULL OR p.capacity - rckt_gala.product_tickets_taken(p.id) >= p.quantity);
$$;

-- ------------------------------------------------------------------------------
-- 6b. RESERVAS VENCIDAS: marca como expired (chamada antes de listar/criar/confirmar)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION rckt_gala.expire_stale_orders()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = rckt_gala, public
AS $$
DECLARE
    v_count INTEGER;
BEGIN
    UPDATE rckt_gala.orders SET status = 'expired'
    WHERE status = 'pending' AND reserved_until IS NOT NULL AND reserved_until <= now();
    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count;
END;
$$;

-- ------------------------------------------------------------------------------
-- 6c. CUPONS: cálculo do desconto e regra única de validação
--     coupon_check é usada por create_order (cobrança) e coupon_preview (site): as duas nunca
--     divergem. Erros: coupon_invalid (não existe, pausado ou vencido: mesma mensagem para os três),
--     coupon_not_applicable e coupon_exhausted. Estes dois só aparecem para código que existe:
--     aceito de propósito (o código é público e as tentativas por IP têm limite).
-- ------------------------------------------------------------------------------

-- Desconto em centavos: percentual arredondado ao centavo mais próximo (só inteiros).
-- Nunca zera o valor: o gateway não cobra R$ 0,00.
CREATE OR REPLACE FUNCTION rckt_gala.coupon_discount_cents(p_amount_cents INTEGER, p_percent_off INTEGER)
RETURNS INTEGER
LANGUAGE sql
IMMUTABLE
STRICT
AS $$
    SELECT least(((p_amount_cents::BIGINT * p_percent_off + 50) / 100)::INTEGER, greatest(p_amount_cents - 1, 0));
$$;

-- Usos de um cupom: pedidos pagos + pendentes com reserva viva (mesma lógica de product_tickets_taken).
-- Estorno, expiração e cancelamento "devolvem" o uso sozinhos. p_exclude_order = pedido que está
-- sendo reprecificado (não conta como uso de si mesmo).
CREATE OR REPLACE FUNCTION rckt_gala.coupon_uses(p_coupon_id UUID, p_exclude_order UUID DEFAULT NULL)
RETURNS INTEGER
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = rckt_gala, public
AS $$
    SELECT count(*)::INTEGER
    FROM rckt_gala.orders o
    WHERE o.coupon_id = p_coupon_id
      AND o.id IS DISTINCT FROM p_exclude_order
      AND (o.status = 'paid' OR (o.status = 'pending' AND o.reserved_until > now()));
$$;

-- Regra única: o cupom vale para este acesso (gala | day | both) agora?
-- Devolve {success, coupon_id, code, percent_off} ou {success: false, error}.
-- A assinatura mudou (p_email): remove a antiga para não ficar uma sobrecarga ambígua
DROP FUNCTION IF EXISTS rckt_gala.coupon_check(TEXT, TEXT, UUID);

CREATE OR REPLACE FUNCTION rckt_gala.coupon_check(p_code TEXT, p_access TEXT, p_exclude_order UUID DEFAULT NULL, p_email TEXT DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = rckt_gala, public
AS $$
DECLARE
    v_coupon RECORD;
    v_email TEXT;
BEGIN
    -- Mesma normalização do site (lib/coupons.ts): só A-Z, 0-9, _ e -, em maiúsculas
    SELECT * INTO v_coupon
    FROM rckt_gala.coupons
    WHERE code = upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9_-]', '', 'g'));

    IF NOT FOUND OR NOT v_coupon.is_active OR (v_coupon.expires_at IS NOT NULL AND v_coupon.expires_at <= now()) THEN
        RETURN jsonb_build_object('success', false, 'error', 'coupon_invalid');
    END IF;
    IF v_coupon.applies_to_access IS NOT NULL AND v_coupon.applies_to_access <> p_access THEN
        RETURN jsonb_build_object('success', false, 'error', 'coupon_not_applicable');
    END IF;

    -- Cupom exclusivo de quem comprou o Day: pedido pago (kind paid; cortesia e voluntário não contam; estorno
    -- sai de 'paid') com o MESMO e-mail e acesso day ou both (o combo inclui o Day). Responde só sim/não:
    -- nenhum dado do pedido do Day é devolvido. Isso é um pequeno oráculo ("este e-mail comprou o Day?"),
    -- aceito de propósito e mitigado pelo limite de tentativas por IP das rotas públicas.
    IF v_coupon.requires_day_buyer THEN
        v_email := nullif(lower(trim(coalesce(p_email, ''))), '');
        IF v_email IS NULL OR position('@' in v_email) = 0 THEN
            RETURN jsonb_build_object('success', false, 'error', 'coupon_email_required');
        END IF;
        IF NOT EXISTS (
            SELECT 1 FROM rckt_gala.orders o
            WHERE o.status = 'paid' AND o.kind = 'paid' AND o.access IN ('day', 'both')
              AND lower(trim(o.buyer_email)) = v_email
        ) THEN
            RETURN jsonb_build_object('success', false, 'error', 'coupon_not_day_buyer');
        END IF;
    END IF;

    IF v_coupon.max_uses IS NOT NULL AND rckt_gala.coupon_uses(v_coupon.id, p_exclude_order) >= v_coupon.max_uses THEN
        RETURN jsonb_build_object('success', false, 'error', 'coupon_exhausted');
    END IF;

    RETURN jsonb_build_object('success', true, 'coupon_id', v_coupon.id, 'code', v_coupon.code, 'percent_off', v_coupon.percent_off);
END;
$$;

-- Prévia para o site (POST /api/coupons/validate): só leitura. Devolve o percentual e, para Pix e
-- cartão, o desconto e o total já calculados aqui (a tela não repete a fórmula). card = null
-- quando o ingresso não aceita cartão.
-- A assinatura mudou (p_email): remove a antiga para não ficar uma sobrecarga ambígua
DROP FUNCTION IF EXISTS rckt_gala.coupon_preview(TEXT, UUID);

CREATE OR REPLACE FUNCTION rckt_gala.coupon_preview(p_code TEXT, p_product_id UUID, p_email TEXT DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = rckt_gala, public
AS $$
DECLARE
    v_product RECORD;
    v_check JSONB;
    v_percent INTEGER;
    v_pix_discount INTEGER;
    v_card_discount INTEGER;
BEGIN
    SELECT * INTO v_product FROM rckt_gala.ticket_products WHERE id = p_product_id;
    IF NOT FOUND OR NOT v_product.is_active THEN
        RETURN jsonb_build_object('success', false, 'error', 'product_unavailable');
    END IF;

    v_check := rckt_gala.coupon_check(p_code, v_product.access, NULL, p_email);
    IF NOT (v_check->>'success')::BOOLEAN THEN
        RETURN v_check;
    END IF;

    v_percent := (v_check->>'percent_off')::INTEGER;
    v_pix_discount := rckt_gala.coupon_discount_cents(v_product.price_cents, v_percent);
    v_card_discount := rckt_gala.coupon_discount_cents(v_product.card_price_cents, v_percent);  -- NULL sem preço no cartão (função STRICT)

    RETURN jsonb_build_object(
        'success', true,
        'code', v_check->>'code',
        'percent_off', v_percent,
        'pix', jsonb_build_object('discount_cents', v_pix_discount, 'total_cents', v_product.price_cents - v_pix_discount),
        'card', CASE
                    WHEN v_card_discount IS NULL THEN NULL
                    ELSE jsonb_build_object('discount_cents', v_card_discount, 'total_cents', v_product.card_price_cents - v_card_discount)
                END
    );
END;
$$;

-- ------------------------------------------------------------------------------
-- 7. CRIAR PEDIDO (atômico, com reserva de vaga por N minutos)
--    Reaproveita um pedido pendente do mesmo e-mail + produto ainda dentro da reserva.
--    p_coupon_code (opcional): o desconto é aplicado AQUI, sob o lock, nunca pela rota. Cupom
--    informado e inválido devolve erro (coupon_*); nunca é ignorado em silêncio.
-- ------------------------------------------------------------------------------
-- A assinatura mudou (novo parâmetro p_coupon_code): remove a antiga para não ficar ambígua
DROP FUNCTION IF EXISTS rckt_gala.create_order(UUID, TEXT, TEXT, TEXT, TEXT[], TEXT, TEXT, INTEGER, INTEGER, TEXT, TEXT);

CREATE OR REPLACE FUNCTION rckt_gala.create_order(
    p_product_id UUID,
    p_buyer_name TEXT,
    p_buyer_phone TEXT,
    p_buyer_email TEXT,
    p_attendee_names TEXT[],
    p_source TEXT DEFAULT 'direct',
    p_provider TEXT DEFAULT 'mercadopago',
    p_reservation_minutes INTEGER DEFAULT 30,
    p_age INTEGER DEFAULT NULL,
    p_instagram TEXT DEFAULT NULL,
    p_payment_method TEXT DEFAULT 'pix',
    p_coupon_code TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = rckt_gala, public
AS $$
DECLARE
    v_product RECORD;
    v_order RECORD;
    v_phone TEXT := nullif(regexp_replace(coalesce(p_buyer_phone, ''), '\D', '', 'g'), '');
    v_email TEXT := nullif(lower(trim(coalesce(p_buyer_email, ''))), '');
    v_names TEXT[];
    v_method TEXT := CASE WHEN p_payment_method = 'card' THEN 'card' ELSE 'pix' END;
    v_amount INTEGER;             -- preço de tabela da forma de pagamento (antes do cupom)
    v_coupon JSONB;
    v_coupon_id UUID;
    v_coupon_code TEXT;
    v_discount INTEGER := 0;
    v_total INTEGER;              -- o que vai ao gateway: v_amount - v_discount
    v_reuse_id UUID;
    v_prev_ref TEXT;
    v_prev_method TEXT;
BEGIN
    -- Serializa as reservas para nunca vender acima da capacidade
    PERFORM pg_advisory_xact_lock(hashtext('create_order'));

    IF trim(coalesce(p_buyer_name, '')) = '' OR v_phone IS NULL OR v_email IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'missing_fields');
    END IF;

    SELECT * INTO v_product FROM rckt_gala.ticket_products WHERE id = p_product_id;
    IF NOT FOUND OR NOT v_product.is_active THEN
        RETURN jsonb_build_object('success', false, 'error', 'product_unavailable');
    END IF;
    IF v_product.sales_end_at IS NOT NULL AND v_product.sales_end_at <= now() THEN
        RETURN jsonb_build_object('success', false, 'error', 'sales_closed');
    END IF;

    -- Preço depende da forma de pagamento: Pix = tabela; cartão = preço com a taxa embutida
    IF v_method = 'card' THEN
        IF v_product.card_price_cents IS NULL THEN
            RETURN jsonb_build_object('success', false, 'error', 'card_unavailable');
        END IF;
        v_amount := v_product.card_price_cents;
    ELSE
        v_amount := v_product.price_cents;
    END IF;

    -- Nomes de quem entra: limpa vazios; exige exatamente `quantity` nomes
    SELECT array_agg(trim(n)) INTO v_names
    FROM unnest(coalesce(p_attendee_names, '{}')) AS n
    WHERE trim(coalesce(n, '')) <> '';
    IF v_names IS NULL OR array_length(v_names, 1) IS NULL THEN
        v_names := ARRAY[trim(p_buyer_name)];
    END IF;
    IF array_length(v_names, 1) <> v_product.quantity THEN
        RETURN jsonb_build_object('success', false, 'error', 'attendee_names_required', 'expected', v_product.quantity);
    END IF;

    -- Libera reservas vencidas
    PERFORM rckt_gala.expire_stale_orders();

    -- Pedido pendente válido do mesmo comprador para o mesmo produto (candidato a reaproveitar).
    -- FOR UPDATE: trava a linha como o confirm_payment faz. Se o webhook estiver confirmando este
    -- pagamento, esperamos; quando ele libera, o pedido já é 'paid', deixa de casar com o WHERE e não
    -- é reprecificado (o LIMIT atua sobre as linhas já travadas e conferidas de novo).
    -- Guarda o id logo em seguida: FOUND é zerado pelo próximo comando que o altera (v_reuse_id NULL = nenhum).
    SELECT id, amount_cents, reserved_until, checkout_url, pix_code, provider_ref, payment_method,
           coupon_code, discount_cents
    INTO v_order
    FROM rckt_gala.orders
    WHERE status = 'pending' AND product_id = p_product_id AND buyer_email = v_email
      AND reserved_until > now()
    ORDER BY created_at DESC
    LIMIT 1
    FOR UPDATE;
    v_reuse_id := CASE WHEN FOUND THEN v_order.id END;

    -- Cupom (opcional). Os usos já descontam as reservas vencidas liberadas acima, e o pedido
    -- reaproveitado não conta como uso de si mesmo (quem troca Pix/cartão com o último uso).
    IF nullif(trim(coalesce(p_coupon_code, '')), '') IS NOT NULL THEN
        v_coupon := rckt_gala.coupon_check(p_coupon_code, v_product.access, v_reuse_id, v_email);
        IF NOT (v_coupon->>'success')::BOOLEAN THEN
            RETURN v_coupon;
        END IF;
        v_coupon_id := (v_coupon->>'coupon_id')::UUID;
        v_coupon_code := v_coupon->>'code';
        v_discount := rckt_gala.coupon_discount_cents(v_amount, (v_coupon->>'percent_off')::INTEGER);
    END IF;
    v_total := v_amount - v_discount;

    IF v_reuse_id IS NOT NULL THEN
        -- Trocou de forma de pagamento (Pix <-> cartão) ou de cupom (aplicou, trocou ou removeu):
        -- mantém a reserva, recalcula o valor e gera uma cobrança nova. A cobrança antiga é devolvida
        -- para o site cancelar no gateway (evita pagamento duplo). O cupom é comparado pelo código
        -- gravado no pedido, que sobrevive a exclusão/renomeação do cupom.
        IF v_order.payment_method <> v_method OR v_order.coupon_code IS DISTINCT FROM v_coupon_code THEN
            v_prev_ref := v_order.provider_ref;
            v_prev_method := v_order.payment_method;

            UPDATE rckt_gala.orders
            SET payment_method = v_method, amount_cents = v_total,
                coupon_id = v_coupon_id, coupon_code = v_coupon_code, discount_cents = v_discount,
                pix_code = NULL, checkout_url = NULL, provider_ref = NULL, attendee_names = v_names
            WHERE id = v_reuse_id AND status = 'pending'
            RETURNING id, amount_cents, reserved_until INTO v_order;

            -- Com o FOR UPDATE acima não deveria acontecer; se o pedido deixou de ser pendente, nunca o reprecifica
            IF NOT FOUND THEN
                RETURN jsonb_build_object('success', false, 'error', 'order_changed');
            END IF;

            RETURN jsonb_build_object(
                'success', true, 'reused', false,
                'order_id', v_order.id,
                'amount_cents', v_order.amount_cents,
                'discount_cents', v_discount,
                'coupon_code', v_coupon_code,
                'payment_method', v_method,
                'reserved_until', v_order.reserved_until,
                'checkout_url', null, 'pix_code', null, 'provider_ref', null,
                'previous_provider_ref', v_prev_ref,
                'previous_payment_method', v_prev_method,
                'product_name', v_product.name,
                'quantity', v_product.quantity
            );
        END IF;

        -- Mesma forma de pagamento e mesmo cupom: devolve o pedido como está (valor já cobrado)
        RETURN jsonb_build_object(
            'success', true, 'reused', true,
            'order_id', v_order.id,
            'amount_cents', v_order.amount_cents,
            'discount_cents', v_order.discount_cents,
            'coupon_code', v_order.coupon_code,
            'payment_method', v_order.payment_method,
            'reserved_until', v_order.reserved_until,
            'checkout_url', v_order.checkout_url,
            'pix_code', v_order.pix_code,
            'provider_ref', v_order.provider_ref,
            'product_name', v_product.name,
            'quantity', v_product.quantity
        );
    END IF;

    IF v_product.capacity IS NOT NULL
       AND v_product.capacity - rckt_gala.product_tickets_taken(v_product.id) < v_product.quantity THEN
        RETURN jsonb_build_object('success', false, 'error', 'sold_out');
    END IF;

    INSERT INTO rckt_gala.orders (
        product_id, buyer_name, buyer_phone, buyer_email, age, instagram, source,
        attendee_names, quantity, access, kind, amount_cents, payment_method, status, reserved_until, provider,
        coupon_id, coupon_code, discount_cents
    ) VALUES (
        v_product.id, trim(p_buyer_name), v_phone, v_email, p_age, nullif(trim(coalesce(p_instagram, '')), ''),
        coalesce(nullif(trim(p_source), ''), 'direct'),
        v_names, v_product.quantity, v_product.access, 'paid', v_total, v_method, 'pending',
        now() + make_interval(mins => p_reservation_minutes), p_provider,
        v_coupon_id, v_coupon_code, v_discount
    )
    RETURNING id, amount_cents, reserved_until INTO v_order;

    RETURN jsonb_build_object(
        'success', true, 'reused', false,
        'order_id', v_order.id,
        'amount_cents', v_order.amount_cents,
        'discount_cents', v_discount,
        'coupon_code', v_coupon_code,
        'payment_method', v_method,
        'reserved_until', v_order.reserved_until,
        'checkout_url', null, 'pix_code', null, 'provider_ref', null,
        'product_name', v_product.name,
        'quantity', v_product.quantity
    );
END;
$$;

-- ------------------------------------------------------------------------------
-- 8. CONFIRMAR PAGAMENTO + EMITIR INGRESSOS (atômico e idempotente)
--    Só deve ser chamada depois que o backend verificou o pagamento no gateway.
--    Usada também pela aprovação manual (transaction_id 'MANUAL-...').
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION rckt_gala.confirm_payment(
    p_order_id UUID,
    p_transaction_id TEXT,
    p_paid_amount_cents INTEGER,
    p_capture_method TEXT DEFAULT NULL,
    p_receipt_url TEXT DEFAULT NULL,
    p_provider_ref TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = rckt_gala, public
AS $$
DECLARE
    v_order RECORD;
    v_name TEXT;
    v_tickets JSONB;
    v_prefix TEXT;
BEGIN
    SELECT * INTO v_order FROM rckt_gala.orders WHERE id = p_order_id FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'order_not_found');
    END IF;

    -- Notificação repetida do mesmo pagamento
    IF v_order.status IN ('paid', 'duplicate') THEN
        SELECT coalesce(jsonb_agg(jsonb_build_object('attendee_name', t.attendee_name, 'ticket_code', t.ticket_code, 'access', t.access) ORDER BY t.created_at), '[]'::jsonb)
        INTO v_tickets FROM rckt_gala.tickets t WHERE t.order_id = v_order.id;
        RETURN jsonb_build_object('success', true, 'newly_paid', false, 'duplicate', v_order.status = 'duplicate', 'tickets', v_tickets);
    END IF;

    -- Pagamento aceito mesmo se a reserva expirou: o dinheiro já entrou
    UPDATE rckt_gala.orders
    SET status = 'paid',
        transaction_id = p_transaction_id,
        paid_amount_cents = p_paid_amount_cents,
        capture_method = p_capture_method,
        receipt_url = p_receipt_url,
        provider_ref = coalesce(p_provider_ref, provider_ref),
        paid_at = now()
    WHERE id = v_order.id;

    -- Um ingresso por nome
    v_prefix := CASE v_order.access WHEN 'day' THEN 'RD-' ELSE 'RG-' END;
    FOREACH v_name IN ARRAY v_order.attendee_names LOOP
        INSERT INTO rckt_gala.tickets (order_id, attendee_name, ticket_code, access, kind)
        VALUES (v_order.id, v_name, v_prefix || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)), v_order.access, 'paid');
    END LOOP;

    SELECT coalesce(jsonb_agg(jsonb_build_object('attendee_name', t.attendee_name, 'ticket_code', t.ticket_code, 'access', t.access) ORDER BY t.created_at), '[]'::jsonb)
    INTO v_tickets FROM rckt_gala.tickets t WHERE t.order_id = v_order.id;

    RETURN jsonb_build_object(
        'success', true,
        'newly_paid', true,
        'duplicate', false,
        'order_id', v_order.id,
        'buyer_name', v_order.buyer_name,
        'buyer_email', v_order.buyer_email,
        'access', v_order.access,
        'tickets', v_tickets,
        'receipt_url', p_receipt_url
    );
END;
$$;

-- ------------------------------------------------------------------------------
-- 9. CORTESIA / VOLUNTÁRIO (emitido só pelo admin, sem pagamento)
--    Cria um pedido kind=courtesy|volunteer já pago (R$ 0) com 1 ingresso.
--    Não ocupa capacidade de produto (product_id NULL) e não entra na receita.
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION rckt_gala.issue_courtesy_ticket(
    p_name TEXT,
    p_phone TEXT,
    p_email TEXT,
    p_access TEXT DEFAULT 'gala',
    p_note TEXT DEFAULT NULL,
    p_kind TEXT DEFAULT 'courtesy'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = rckt_gala, public
AS $$
DECLARE
    v_order RECORD;
    v_kind TEXT := CASE WHEN p_kind = 'volunteer' THEN 'volunteer' ELSE 'courtesy' END;
    v_access TEXT := CASE WHEN p_access IN ('gala', 'day', 'both') THEN p_access ELSE 'gala' END;
    v_code TEXT := CASE WHEN p_kind = 'volunteer' THEN 'RG-V-' ELSE 'RG-C-' END
                   || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
    v_phone TEXT := nullif(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), '');
    v_email TEXT := nullif(lower(trim(coalesce(p_email, ''))), '');
    v_ticket RECORD;
BEGIN
    IF trim(coalesce(p_name, '')) = '' THEN
        RETURN jsonb_build_object('success', false, 'error', 'missing_fields');
    END IF;
    IF v_kind = 'courtesy' AND v_phone IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'missing_fields');
    END IF;

    -- Mesma pessoa (telefone ou e-mail) já com cortesia/voluntário ativo: devolve o existente
    IF v_phone IS NOT NULL OR v_email IS NOT NULL THEN
        SELECT o.id, o.buyer_name, o.buyer_email, o.buyer_phone, t.ticket_code, t.kind, t.access
        INTO v_ticket
        FROM rckt_gala.orders o
        JOIN rckt_gala.tickets t ON t.order_id = o.id AND t.status = 'issued'
        WHERE o.kind IN ('courtesy', 'volunteer') AND o.status = 'paid'
          AND ((v_phone IS NOT NULL AND o.buyer_phone = v_phone) OR (v_email IS NOT NULL AND o.buyer_email = v_email))
        LIMIT 1;
        IF FOUND THEN
            RETURN jsonb_build_object(
                'success', true, 'already_issued', true,
                'order_id', v_ticket.id, 'name', v_ticket.buyer_name, 'email', v_ticket.buyer_email, 'phone', v_ticket.buyer_phone,
                'ticket_code', v_ticket.ticket_code, 'kind', v_ticket.kind, 'access', v_ticket.access
            );
        END IF;
    END IF;

    INSERT INTO rckt_gala.orders (
        product_id, buyer_name, buyer_phone, buyer_email, source, attendee_names, quantity, access, kind,
        amount_cents, status, provider, paid_amount_cents, paid_at, notes
    ) VALUES (
        NULL, trim(p_name), v_phone, v_email, v_kind, ARRAY[trim(p_name)], 1, v_access, v_kind,
        0, 'paid', 'admin', 0, now(), nullif(trim(coalesce(p_note, '')), '')
    )
    RETURNING id, buyer_name, buyer_email, buyer_phone INTO v_order;

    INSERT INTO rckt_gala.tickets (order_id, attendee_name, ticket_code, access, kind, note)
    VALUES (v_order.id, trim(p_name), v_code, v_access, v_kind, nullif(trim(coalesce(p_note, '')), ''));

    RETURN jsonb_build_object(
        'success', true, 'already_issued', false,
        'order_id', v_order.id, 'name', v_order.buyer_name, 'email', v_order.buyer_email, 'phone', v_order.buyer_phone,
        'ticket_code', v_code, 'kind', v_kind, 'access', v_access
    );
END;
$$;

-- ------------------------------------------------------------------------------
-- 10. CHECK-IN ATÔMICO (um por evento: 'gala' ou 'day')
--     A linha do ingresso fica bloqueada enquanto é validada, então duas
--     portarias não aprovam o mesmo QR ao mesmo tempo.
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION rckt_gala.check_in_ticket(p_ticket_code TEXT, p_event TEXT DEFAULT 'gala')
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = rckt_gala, public
AS $$
DECLARE
    v_ticket RECORD;
    v_order RECORD;
    v_code TEXT := upper(trim(p_ticket_code));
    v_event TEXT := CASE WHEN p_event = 'day' THEN 'day' ELSE 'gala' END;
    v_already TIMESTAMP WITH TIME ZONE;
BEGIN
    IF v_code IS NULL OR v_code = '' THEN
        RETURN jsonb_build_object('success', false, 'status', 'invalid', 'error', 'Código do ingresso é obrigatório.');
    END IF;

    SELECT * INTO v_ticket FROM rckt_gala.tickets WHERE ticket_code = v_code FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'status', 'not_found', 'error', 'Ingresso não encontrado.');
    END IF;

    SELECT status, buyer_name INTO v_order FROM rckt_gala.orders WHERE id = v_ticket.order_id;

    IF v_ticket.status = 'cancelled' OR v_order.status <> 'paid' THEN
        RETURN jsonb_build_object('success', false, 'status', 'not_eligible', 'error', 'Este ingresso não está autorizado para entrada.',
            'name', v_ticket.attendee_name, 'ticket_code', v_ticket.ticket_code, 'kind', v_ticket.kind, 'access', v_ticket.access);
    END IF;

    IF NOT (v_ticket.access = 'both' OR v_ticket.access = v_event) THEN
        RETURN jsonb_build_object('success', false, 'status', 'wrong_event',
            'error', CASE WHEN v_event = 'gala' THEN 'Este ingresso vale só para o Rocket Day, não para a Gala.' ELSE 'Este ingresso vale só para a Rocket Gala, não para o Rocket Day.' END,
            'name', v_ticket.attendee_name, 'ticket_code', v_ticket.ticket_code, 'kind', v_ticket.kind, 'access', v_ticket.access);
    END IF;

    v_already := CASE WHEN v_event = 'gala' THEN v_ticket.checkin_gala_at ELSE v_ticket.checkin_day_at END;
    IF v_already IS NOT NULL THEN
        RETURN jsonb_build_object('success', false, 'status', 'already_checked_in', 'error', 'Este ingresso já foi utilizado.',
            'name', v_ticket.attendee_name, 'ticket_code', v_ticket.ticket_code, 'kind', v_ticket.kind, 'access', v_ticket.access,
            'checkin_at', v_already);
    END IF;

    IF v_event = 'gala' THEN
        UPDATE rckt_gala.tickets SET checkin_gala_at = now() WHERE id = v_ticket.id;
    ELSE
        UPDATE rckt_gala.tickets SET checkin_day_at = now() WHERE id = v_ticket.id;
    END IF;

    RETURN jsonb_build_object('success', true, 'status', 'checked_in',
        'name', v_ticket.attendee_name, 'ticket_code', v_ticket.ticket_code, 'kind', v_ticket.kind, 'access', v_ticket.access,
        'buyer_name', v_order.buyer_name, 'checkin_at', now());
END;
$$;

-- ------------------------------------------------------------------------------
-- 10b. ESTORNO / CHARGEBACK: pedido vira refunded e os ingressos deixam de valer
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION rckt_gala.revoke_payment(
    p_order_id UUID,
    p_reason TEXT DEFAULT 'refunded',
    p_transaction_id TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = rckt_gala, public
AS $$
DECLARE
    v_order RECORD;
    v_codes TEXT[];
BEGIN
    SELECT * INTO v_order FROM rckt_gala.orders WHERE id = p_order_id FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'order_not_found');
    END IF;
    IF v_order.status = 'refunded' THEN
        RETURN jsonb_build_object('success', true, 'already_revoked', true, 'order_id', v_order.id);
    END IF;
    IF v_order.status NOT IN ('paid', 'duplicate') THEN
        RETURN jsonb_build_object('success', false, 'error', 'not_paid', 'status', v_order.status);
    END IF;

    SELECT coalesce(array_agg(t.ticket_code ORDER BY t.created_at), '{}') INTO v_codes
    FROM rckt_gala.tickets t WHERE t.order_id = v_order.id AND t.status = 'issued';

    UPDATE rckt_gala.tickets SET status = 'cancelled' WHERE order_id = v_order.id;
    UPDATE rckt_gala.orders
    SET status = 'refunded',
        refunded_at = now(),
        notes = concat_ws(E'\n', notes, 'Estorno (' || coalesce(p_reason, 'refunded') || ')' || coalesce(' ' || p_transaction_id, '') || ' em ' || to_char(now() AT TIME ZONE 'America/Sao_Paulo', 'DD/MM HH24:MI'))
    WHERE id = v_order.id;

    RETURN jsonb_build_object(
        'success', true, 'already_revoked', false,
        'order_id', v_order.id, 'buyer_name', v_order.buyer_name, 'buyer_email', v_order.buyer_email,
        'codes', to_jsonb(v_codes)
    );
END;
$$;

-- ------------------------------------------------------------------------------
-- 10c. PAINEL: resumo da tela de pedidos
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION rckt_gala.admin_stats()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = rckt_gala, public
AS $$
DECLARE
    v_result JSONB;
BEGIN
    PERFORM rckt_gala.expire_stale_orders();

    SELECT jsonb_build_object(
        'paidOrders', (SELECT count(*) FROM rckt_gala.orders WHERE status = 'paid' AND kind = 'paid'),
        'pending', (SELECT count(*) FROM rckt_gala.orders WHERE status = 'pending'),
        'revenue', (SELECT coalesce(sum(coalesce(paid_amount_cents, amount_cents)), 0) FROM rckt_gala.orders WHERE status = 'paid' AND kind = 'paid'),
        'tickets', (SELECT count(*) FROM rckt_gala.tickets t JOIN rckt_gala.orders o ON o.id = t.order_id WHERE t.status = 'issued' AND o.status = 'paid'),
        'gala', (SELECT count(*) FROM rckt_gala.tickets t JOIN rckt_gala.orders o ON o.id = t.order_id WHERE t.status = 'issued' AND o.status = 'paid' AND t.access <> 'day'),
        'day', (SELECT count(*) FROM rckt_gala.tickets t JOIN rckt_gala.orders o ON o.id = t.order_id WHERE t.status = 'issued' AND o.status = 'paid' AND t.access <> 'gala'),
        'courtesy', (SELECT count(*) FROM rckt_gala.tickets t JOIN rckt_gala.orders o ON o.id = t.order_id WHERE t.status = 'issued' AND o.status = 'paid' AND t.kind <> 'paid'),
        'total', (SELECT count(*) FROM rckt_gala.orders)
    ) INTO v_result;

    RETURN v_result;
END;
$$;

-- ------------------------------------------------------------------------------
-- 10d. PAINEL: busca paginada de pedidos (filtro no banco; p_before = cursor)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION rckt_gala.admin_search_orders(
    p_status TEXT DEFAULT 'all',
    p_q TEXT DEFAULT NULL,
    p_before TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    p_limit INTEGER DEFAULT 100
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = rckt_gala, public
AS $$
DECLARE
    v_q TEXT := nullif(lower(trim(coalesce(p_q, ''))), '');
    v_digits TEXT := nullif(regexp_replace(coalesce(p_q, ''), '\D', '', 'g'), '');
    v_limit INTEGER := least(greatest(coalesce(p_limit, 100), 1), 500);
    v_rows JSONB;
BEGIN
    PERFORM rckt_gala.expire_stale_orders();

    SELECT coalesce(jsonb_agg(row_to_json(x)::jsonb ORDER BY x.created_at DESC), '[]'::jsonb) INTO v_rows
    FROM (
        SELECT o.*,
               p.name AS product_name,
               (SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.created_at), '[]'::jsonb)
                  FROM rckt_gala.tickets t WHERE t.order_id = o.id) AS tickets
        FROM rckt_gala.orders o
        LEFT JOIN rckt_gala.ticket_products p ON p.id = o.product_id
        WHERE (p_status IS NULL OR p_status = 'all' OR o.status = p_status)
          AND (p_before IS NULL OR o.created_at < p_before)
          AND (
                v_q IS NULL
                OR lower(o.buyer_name) LIKE '%' || v_q || '%'
                OR lower(coalesce(o.buyer_email, '')) LIKE '%' || v_q || '%'
                OR lower(array_to_string(o.attendee_names, ' ')) LIKE '%' || v_q || '%'
                OR (length(coalesce(v_digits, '')) >= 4 AND coalesce(o.buyer_phone, '') LIKE '%' || v_digits || '%')
                OR o.id::text LIKE v_q || '%'
                OR EXISTS (
                    SELECT 1 FROM rckt_gala.tickets t
                    WHERE t.order_id = o.id
                      AND (lower(t.ticket_code) LIKE '%' || v_q || '%' OR lower(t.attendee_name) LIKE '%' || v_q || '%')
                )
              )
        ORDER BY o.created_at DESC
        LIMIT v_limit
    ) x;

    RETURN v_rows;
END;
$$;

-- ------------------------------------------------------------------------------
-- 10e. MÉTRICAS (/admin/analytics) agregadas no banco
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION rckt_gala.analytics_summary()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = rckt_gala, public
AS $$
DECLARE
    v_paid_orders INTEGER;
    v_created_orders INTEGER;
    v_result JSONB;
BEGIN
    PERFORM rckt_gala.expire_stale_orders();

    SELECT count(*) INTO v_paid_orders FROM rckt_gala.orders WHERE status = 'paid' AND kind = 'paid';
    SELECT count(*) INTO v_created_orders FROM rckt_gala.orders WHERE kind = 'paid';

    WITH paid_tickets AS (
        SELECT t.* FROM rckt_gala.tickets t JOIN rckt_gala.orders o ON o.id = t.order_id
        WHERE t.status = 'issued' AND o.status = 'paid'
    ),
    paid_orders AS (
        SELECT o.*, coalesce(o.paid_amount_cents, o.amount_cents) AS revenue_cents, p.name AS product_name
        FROM rckt_gala.orders o LEFT JOIN rckt_gala.ticket_products p ON p.id = o.product_id
        WHERE o.status = 'paid' AND o.kind = 'paid'
    ),
    created_orders AS (
        SELECT o.*, coalesce(o.paid_amount_cents, o.amount_cents) AS revenue_cents
        FROM rckt_gala.orders o WHERE o.kind = 'paid'
    )
    SELECT jsonb_build_object(
        'totals', jsonb_build_object(
            'ordersPaid', v_paid_orders,
            'ordersPending', (SELECT count(*) FROM rckt_gala.orders WHERE status = 'pending'),
            'ordersExpired', (SELECT count(*) FROM rckt_gala.orders WHERE status IN ('expired', 'cancelled')),
            'ordersRefunded', (SELECT count(*) FROM rckt_gala.orders WHERE status = 'refunded'),
            'ticketsPaid', (SELECT count(*) FROM paid_tickets WHERE kind = 'paid'),
            'ticketsCourtesy', (SELECT count(*) FROM paid_tickets WHERE kind = 'courtesy'),
            'ticketsVolunteer', (SELECT count(*) FROM paid_tickets WHERE kind = 'volunteer'),
            'revenueCents', (SELECT coalesce(sum(revenue_cents), 0) FROM paid_orders),
            'ticketGala', (SELECT count(*) FROM paid_tickets WHERE access <> 'day'),
            'ticketDay', (SELECT count(*) FROM paid_tickets WHERE access <> 'gala'),
            'checkinGala', (SELECT count(*) FROM paid_tickets WHERE checkin_gala_at IS NOT NULL),
            'checkinDay', (SELECT count(*) FROM paid_tickets WHERE checkin_day_at IS NOT NULL),
            'conversion', CASE WHEN v_created_orders > 0 THEN round(100.0 * v_paid_orders / v_created_orders) ELSE 0 END
        ),
        'byProduct', (
            SELECT coalesce(jsonb_agg(jsonb_build_object('name', name, 'orders', orders, 'tickets', tickets, 'revenueCents', revenue) ORDER BY revenue DESC), '[]'::jsonb)
            FROM (
                SELECT coalesce(product_name, 'Outro') AS name, count(*) AS orders, sum(quantity) AS tickets, sum(revenue_cents) AS revenue
                FROM paid_orders GROUP BY coalesce(product_name, 'Outro')
            ) bp
        ),
        'byDay', (
            SELECT coalesce(jsonb_agg(jsonb_build_object('day', day_label, 'orders', orders, 'paid', paid, 'revenueCents', revenue) ORDER BY day_key), '[]'::jsonb)
            FROM (
                SELECT (created_at AT TIME ZONE 'America/Sao_Paulo')::date AS day_key,
                       to_char(created_at AT TIME ZONE 'America/Sao_Paulo', 'DD/MM') AS day_label,
                       count(*) AS orders,
                       count(*) FILTER (WHERE status = 'paid') AS paid,
                       coalesce(sum(revenue_cents) FILTER (WHERE status = 'paid'), 0) AS revenue
                FROM created_orders
                GROUP BY 1, 2
            ) bd
        ),
        'bySource', (
            SELECT coalesce(jsonb_agg(jsonb_build_object('source', source, 'orders', orders, 'paid', paid) ORDER BY orders DESC), '[]'::jsonb)
            FROM (
                SELECT coalesce(nullif(source, ''), 'direct') AS source, count(*) AS orders, count(*) FILTER (WHERE status = 'paid') AS paid
                FROM created_orders GROUP BY 1
            ) bs
        ),
        'ages', (
            SELECT jsonb_agg(jsonb_build_object('range', r.label, 'count', (SELECT count(*) FROM paid_orders po WHERE po.age IS NOT NULL AND po.age BETWEEN r.lo AND r.hi)) ORDER BY r.lo)
            FROM (VALUES ('até 13', 0, 13), ('14–15', 14, 15), ('16–17', 16, 17), ('18–21', 18, 21), ('22–29', 22, 29), ('30+', 30, 200)) AS r(label, lo, hi)
        ),
        'generatedAt', now()
    ) INTO v_result;

    RETURN v_result;
END;
$$;

-- ------------------------------------------------------------------------------
-- 10g. ACESSOS: registra uma visita (idempotente por sessão × página × dia)
--      p_count_hit = false quando o reenvio só acrescenta a geo (visitante aceitou cookies)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION rckt_gala.track_page_view(
    p_session_id UUID,
    p_path TEXT,
    p_source TEXT,
    p_referrer_host TEXT,
    p_country TEXT,
    p_region TEXT,
    p_city TEXT,
    p_count_hit BOOLEAN DEFAULT true
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = rckt_gala, public
AS $$
BEGIN
    INSERT INTO rckt_gala.page_views (session_id, path, source, referrer_host, country, region, city, hits)
    VALUES (
        p_session_id,
        p_path,
        coalesce(nullif(trim(p_source), ''), 'direct'),
        nullif(trim(p_referrer_host), ''),
        nullif(trim(p_country), ''),
        nullif(trim(p_region), ''),
        nullif(trim(p_city), ''),
        1  -- visita nova sempre conta 1, mesmo quando só chega o reenvio da geo
    )
    ON CONFLICT (session_id, path, day) DO UPDATE SET
        hits = page_views.hits + CASE WHEN p_count_hit THEN 1 ELSE 0 END,
        last_seen_at = now(),
        country = coalesce(excluded.country, page_views.country),
        region = coalesce(excluded.region, page_views.region),
        city = coalesce(excluded.city, page_views.city);
END;
$$;

-- ------------------------------------------------------------------------------
-- 10h. ACESSOS: métricas de visitas (/admin/analytics), separadas de analytics_summary.
--      Visitas = sessões distintas; páginas vistas = soma de hits. Apaga o que passou de 180 dias.
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION rckt_gala.analytics_traffic()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = rckt_gala, public
AS $$
DECLARE
    v_result JSONB;
BEGIN
    DELETE FROM rckt_gala.page_views WHERE day < (now() AT TIME ZONE 'America/Sao_Paulo')::date - 180;

    SELECT jsonb_build_object(
        'totals', jsonb_build_object(
            'views', (SELECT coalesce(sum(hits), 0) FROM rckt_gala.page_views),
            'visits', (SELECT count(DISTINCT session_id) FROM rckt_gala.page_views),
            'consented', (SELECT count(DISTINCT session_id) FROM rckt_gala.page_views WHERE country IS NOT NULL OR region IS NOT NULL OR city IS NOT NULL)
        ),
        'byDay', (
            SELECT coalesce(jsonb_agg(jsonb_build_object('day', to_char(day, 'DD/MM'), 'views', views, 'visits', visits) ORDER BY day), '[]'::jsonb)
            FROM (SELECT day, sum(hits) AS views, count(DISTINCT session_id) AS visits FROM rckt_gala.page_views GROUP BY day) bd
        ),
        'byPath', (
            SELECT coalesce(jsonb_agg(jsonb_build_object('path', path, 'views', views, 'visits', visits) ORDER BY visits DESC), '[]'::jsonb)
            FROM (SELECT path, sum(hits) AS views, count(DISTINCT session_id) AS visits FROM rckt_gala.page_views GROUP BY path ORDER BY 3 DESC LIMIT 30) bp
        ),
        'bySource', (
            SELECT coalesce(jsonb_agg(jsonb_build_object('source', source, 'visits', visits) ORDER BY visits DESC), '[]'::jsonb)
            FROM (SELECT source, count(DISTINCT session_id) AS visits FROM rckt_gala.page_views GROUP BY source ORDER BY 2 DESC LIMIT 30) bs
        ),
        'byReferrer', (
            SELECT coalesce(jsonb_agg(jsonb_build_object('host', referrer_host, 'visits', visits) ORDER BY visits DESC), '[]'::jsonb)
            FROM (SELECT referrer_host, count(DISTINCT session_id) AS visits FROM rckt_gala.page_views WHERE referrer_host IS NOT NULL GROUP BY referrer_host ORDER BY 2 DESC LIMIT 30) br
        ),
        'byRegion', (
            SELECT coalesce(jsonb_agg(jsonb_build_object('region', region, 'visits', visits) ORDER BY visits DESC), '[]'::jsonb)
            FROM (SELECT region, count(DISTINCT session_id) AS visits FROM rckt_gala.page_views WHERE region IS NOT NULL GROUP BY region ORDER BY 2 DESC LIMIT 30) bg
        ),
        'byCity', (
            SELECT coalesce(jsonb_agg(jsonb_build_object('city', city, 'region', region, 'visits', visits) ORDER BY visits DESC), '[]'::jsonb)
            FROM (SELECT city, region, count(DISTINCT session_id) AS visits FROM rckt_gala.page_views WHERE city IS NOT NULL GROUP BY city, region ORDER BY 3 DESC LIMIT 30) bc
        ),
        'generatedAt', now()
    ) INTO v_result;

    RETURN v_result;
END;
$$;

-- ------------------------------------------------------------------------------
-- 10f. PREMIAÇÃO: categoria aberta, registrar cédula e apurar
-- ------------------------------------------------------------------------------
-- Categoria aceita voto agora? (só online, ativa e dentro do prazo)
CREATE OR REPLACE FUNCTION rckt_gala.award_category_is_open(c rckt_gala.award_categories)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = rckt_gala, public
AS $$
    SELECT c.kind = 'online'
       AND c.is_active
       AND (c.voting_closes_at IS NULL OR c.voting_closes_at > now());
$$;

-- Chave de comparação de nomes: sem acento, minúsculo, espaços colapsados ("Maria  Souza" = "maria souza").
-- Sem a extensão unaccent (o banco é compartilhado): translate cobre o alfabeto do português.
CREATE OR REPLACE FUNCTION rckt_gala.award_normalize_name(p TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
STRICT
AS $$
    SELECT nullif(regexp_replace(trim(lower(translate(p,
        'áàâãäåéèêëíìîïóòôõöúùûüçñýÁÀÂÃÄÅÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑÝ',
        'aaaaaaeeeeiiiiooooouuuucnyAAAAAAEEEEIIIIOOOOOUUUUCNY'))), '\s+', ' ', 'g'), '');
$$;

-- Contagem agregada no banco (o painel nunca carrega os votos um a um).
-- nominee_id NULL = votos em nome livre da categoria.
-- Voto em dupla conta uma vez para cada pessoa do par (participações), por isso o UNION ALL.
CREATE OR REPLACE FUNCTION rckt_gala.award_vote_counts()
RETURNS TABLE (category_id UUID, nominee_id UUID, votes BIGINT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = rckt_gala, public
AS $$
    SELECT t.category_id, t.nominee_id, count(*) AS votes
    FROM (
        SELECT v.category_id, v.nominee_id FROM rckt_gala.award_votes v
        UNION ALL
        SELECT v.category_id, v.nominee2_id FROM rckt_gala.award_votes v WHERE v.nominee2_id IS NOT NULL
    ) t
    GROUP BY t.category_id, t.nominee_id;
$$;

-- Encerra agora todas as categorias online ainda abertas; devolve quantas fechou
CREATE OR REPLACE FUNCTION rckt_gala.close_award_voting()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = rckt_gala, public
AS $$
DECLARE
    v_count INTEGER;
BEGIN
    UPDATE rckt_gala.award_categories SET voting_closes_at = now()
    WHERE kind = 'online' AND (voting_closes_at IS NULL OR voting_closes_at > now());
    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count;
END;
$$;

-- Pós-Gala (LGPD): apaga nome, e-mail e IP; o telefone vira hash para a unicidade continuar valendo.
-- Mantém a contagem. Irreversível: rode só depois da premiação. Devolve quantos votos anonimizou.
CREATE OR REPLACE FUNCTION rckt_gala.award_anonymize()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = rckt_gala, public
AS $$
DECLARE
    v_count INTEGER;
BEGIN
    UPDATE rckt_gala.award_votes
    SET voter_name = '', voter_email = '', ip = NULL, write_in_instagram = NULL,
        voter_phone = 'anon:' || md5(voter_phone)
    WHERE voter_phone NOT LIKE 'anon:%';
    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count;
END;
$$;

-- Grava a cédula inteira de uma vez. Cada item é {"categoryId": uuid, "nomineeId": uuid}
-- ou, em nome livre, {"categoryId": uuid, "writeIn": "Nome", "writeInInstagram": "opcional"}.
-- Em categoria de dupla (pick_count = 2) o item é {"categoryId": uuid, "nomineeIds": [uuid, uuid]}:
-- exige 2 indicados ativos e distintos da categoria e grava o par ordenado (A,B = B,A). Nessa categoria
-- nomineeId único e nome livre são rejeitados.
-- Um voto por telefone por categoria: repetir devolve already_voted (nunca sobrescreve).
-- Categoria fechada/inexistente, indicado inválido ou nome livre fora da regra entram em rejected.
-- Nome livre igual a um indicado ativo (award_normalize_name) vira voto nesse indicado.
CREATE OR REPLACE FUNCTION rckt_gala.cast_vote(
    p_voter_name TEXT,
    p_voter_phone TEXT,
    p_voter_email TEXT,
    p_votes JSONB,
    p_ip TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = rckt_gala, public
AS $$
DECLARE
    v_name TEXT := trim(coalesce(p_voter_name, ''));
    v_phone TEXT := nullif(regexp_replace(coalesce(p_voter_phone, ''), '\D', '', 'g'), '');
    v_email TEXT := nullif(lower(trim(coalesce(p_voter_email, ''))), '');
    v_item JSONB;
    v_category rckt_gala.award_categories%ROWTYPE;
    v_category_id UUID;
    v_nominee_id UUID;
    v_nominee2_id UUID;
    v_a UUID;
    v_b UUID;
    v_write_in TEXT;
    v_key TEXT;
    v_insta TEXT;
    v_inserted INTEGER;
    v_uuid_re CONSTANT TEXT := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
    v_recorded TEXT[] := '{}';
    v_already TEXT[] := '{}';
    v_rejected TEXT[] := '{}';
    v_status TEXT;
BEGIN
    IF v_name = '' OR v_phone IS NULL OR v_email IS NULL THEN
        RETURN jsonb_build_object('success', false, 'status', 'invalid', 'error', 'Nome, WhatsApp e e-mail são obrigatórios.');
    END IF;
    IF p_votes IS NULL OR jsonb_typeof(p_votes) <> 'array' OR jsonb_array_length(p_votes) = 0 THEN
        RETURN jsonb_build_object('success', false, 'status', 'invalid', 'error', 'Escolha pelo menos um indicado.');
    END IF;

    -- Serializa cédulas do mesmo telefone (duas abas não gravam o mesmo voto duas vezes)
    PERFORM pg_advisory_xact_lock(hashtext('cast_vote:' || v_phone));

    FOR v_item IN SELECT value FROM jsonb_array_elements(p_votes) LOOP
        IF NOT (coalesce(v_item->>'categoryId', '') ~* v_uuid_re) THEN
            v_rejected := v_rejected || coalesce(v_item->>'categoryId', '?');
            CONTINUE;
        END IF;
        v_category_id := (v_item->>'categoryId')::UUID;
        v_nominee_id := NULL;
        v_nominee2_id := NULL;
        v_write_in := NULL;
        v_key := NULL;
        v_insta := NULL;

        SELECT * INTO v_category FROM rckt_gala.award_categories WHERE id = v_category_id;
        IF NOT FOUND OR NOT rckt_gala.award_category_is_open(v_category) THEN
            v_rejected := v_rejected || v_category_id::TEXT;
            CONTINUE;
        END IF;

        IF v_category.pick_count = 2 THEN
            -- Dupla: exatamente 2 ids distintos, ambos indicados ativos desta categoria
            IF jsonb_typeof(v_item->'nomineeIds') IS DISTINCT FROM 'array' THEN
                v_rejected := v_rejected || v_category_id::TEXT;
                CONTINUE;
            END IF;
            IF jsonb_array_length(v_item->'nomineeIds') <> 2
               OR NOT (coalesce(v_item->'nomineeIds'->>0, '') ~* v_uuid_re)
               OR NOT (coalesce(v_item->'nomineeIds'->>1, '') ~* v_uuid_re) THEN
                v_rejected := v_rejected || v_category_id::TEXT;
                CONTINUE;
            END IF;
            v_a := (v_item->'nomineeIds'->>0)::UUID;
            v_b := (v_item->'nomineeIds'->>1)::UUID;
            IF v_a = v_b OR (
                SELECT count(*) FROM rckt_gala.award_nominees
                WHERE id IN (v_a, v_b) AND category_id = v_category_id AND is_active
            ) <> 2 THEN
                v_rejected := v_rejected || v_category_id::TEXT;
                CONTINUE;
            END IF;
            v_nominee_id := LEAST(v_a, v_b);
            v_nominee2_id := GREATEST(v_a, v_b);
        ELSIF v_item ? 'nomineeId' THEN
            -- Voto em indicado cadastrado
            IF NOT (coalesce(v_item->>'nomineeId', '') ~* v_uuid_re) THEN
                v_rejected := v_rejected || v_category_id::TEXT;
                CONTINUE;
            END IF;
            v_nominee_id := (v_item->>'nomineeId')::UUID;
            IF NOT EXISTS (SELECT 1 FROM rckt_gala.award_nominees WHERE id = v_nominee_id AND category_id = v_category_id AND is_active) THEN
                v_rejected := v_rejected || v_category_id::TEXT;
                CONTINUE;
            END IF;
        ELSE
            -- Voto em nome livre ("Outra pessoa"): só se a categoria aceitar
            v_write_in := regexp_replace(trim(coalesce(v_item->>'writeIn', '')), '\s+', ' ', 'g');
            v_key := rckt_gala.award_normalize_name(v_write_in);
            IF NOT v_category.allow_write_in OR v_key IS NULL OR char_length(v_write_in) NOT BETWEEN 3 AND 80 THEN
                v_rejected := v_rejected || v_category_id::TEXT;
                CONTINUE;
            END IF;
            v_insta := nullif(lower(ltrim(trim(coalesce(v_item->>'writeInInstagram', '')), '@')), '');
            IF v_insta IS NOT NULL AND v_insta !~ '^[a-z0-9._]{1,30}$' THEN
                v_rejected := v_rejected || v_category_id::TEXT;
                CONTINUE;
            END IF;
            -- Nome digitado é um indicado ativo? Conta como voto nele (sem duplicar na apuração)
            SELECT n.id INTO v_nominee_id
            FROM rckt_gala.award_nominees n
            WHERE n.category_id = v_category_id AND n.is_active AND rckt_gala.award_normalize_name(n.name) = v_key
            ORDER BY n.sort_order, n.created_at
            LIMIT 1;
            IF v_nominee_id IS NOT NULL THEN
                v_write_in := NULL;
                v_key := NULL;
                v_insta := NULL;
            END IF;
        END IF;

        INSERT INTO rckt_gala.award_votes (category_id, nominee_id, nominee2_id, voter_name, voter_phone, voter_email, ip, write_in_name, write_in_key, write_in_instagram)
        VALUES (v_category_id, v_nominee_id, v_nominee2_id, v_name, v_phone, v_email, nullif(trim(coalesce(p_ip, '')), ''), v_write_in, v_key, v_insta)
        ON CONFLICT (voter_phone, category_id) DO NOTHING;
        GET DIAGNOSTICS v_inserted = ROW_COUNT;

        IF v_inserted = 1 THEN
            v_recorded := v_recorded || v_category_id::TEXT;
        ELSE
            v_already := v_already || v_category_id::TEXT;
        END IF;
    END LOOP;

    v_status := CASE
        WHEN coalesce(array_length(v_recorded, 1), 0) > 0 THEN 'recorded'
        WHEN coalesce(array_length(v_already, 1), 0) > 0 THEN 'already_voted'
        ELSE 'rejected'
    END;

    RETURN jsonb_build_object(
        'success', v_status <> 'rejected',
        'status', v_status,
        'error', CASE WHEN v_status = 'rejected' THEN 'Nenhum voto pôde ser registrado: a votação pode ter encerrado.' ELSE NULL END,
        'recorded', to_jsonb(v_recorded),
        'already_voted', to_jsonb(v_already),
        'rejected', to_jsonb(v_rejected)
    );
END;
$$;

-- Apuração (só o painel vê): contagem por indicado + sinais de fraude para a liderança.
-- verified = votantes cujo telefone ou e-mail aparece em algum pedido pago (informativo).
-- Em categoria de dupla, nominees[].votes = participações em pares e pairs = ranking dos pares
-- (b nulo = voto avulso anterior à dupla).
CREATE OR REPLACE FUNCTION rckt_gala.award_results()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = rckt_gala, public
AS $$
DECLARE
    v_result JSONB;
BEGIN
    SELECT jsonb_build_object(
        'categories', (
            SELECT coalesce(jsonb_agg(jsonb_build_object(
                'id', c.id, 'slug', c.slug, 'name', c.name, 'groupLabel', c.group_label, 'kind', c.kind,
                'isActive', c.is_active, 'votingClosesAt', c.voting_closes_at, 'open', rckt_gala.award_category_is_open(c),
                'allowWriteIn', c.allow_write_in,
                'pickCount', c.pick_count,
                'total', (SELECT count(*) FROM rckt_gala.award_votes v WHERE v.category_id = c.id),
                'nominees', (
                    SELECT coalesce(jsonb_agg(jsonb_build_object('id', nv.id, 'name', nv.name, 'subtitle', nv.subtitle, 'isActive', nv.is_active, 'votes', nv.votes)
                                              ORDER BY nv.votes DESC, nv.sort_order, nv.name), '[]'::jsonb)
                    FROM (
                        SELECT n.id, n.name, n.subtitle, n.is_active, n.sort_order,
                               (SELECT count(*) FROM rckt_gala.award_votes v WHERE v.category_id = c.id AND (v.nominee_id = n.id OR v.nominee2_id = n.id)) AS votes
                        FROM rckt_gala.award_nominees n WHERE n.category_id = c.id
                    ) nv
                ),
                'pairs', CASE WHEN c.pick_count = 2 THEN (
                    SELECT coalesce(jsonb_agg(jsonb_build_object(
                                'a', jsonb_build_object('id', p.a_id, 'name', p.a_name),
                                'b', CASE WHEN p.b_id IS NULL THEN NULL ELSE jsonb_build_object('id', p.b_id, 'name', p.b_name) END,
                                'votes', p.votes)
                            ORDER BY p.votes DESC, p.a_name, p.b_name), '[]'::jsonb)
                    FROM (
                        SELECT v.nominee_id AS a_id, na.name AS a_name, v.nominee2_id AS b_id, nb.name AS b_name, count(*) AS votes
                        FROM rckt_gala.award_votes v
                        JOIN rckt_gala.award_nominees na ON na.id = v.nominee_id
                        LEFT JOIN rckt_gala.award_nominees nb ON nb.id = v.nominee2_id
                        WHERE v.category_id = c.id AND v.nominee_id IS NOT NULL
                        GROUP BY v.nominee_id, na.name, v.nominee2_id, nb.name
                    ) p
                ) ELSE '[]'::jsonb END,
                -- Nomes livres agrupados pela chave normalizada; name = grafia mais frequente
                'writeInVotes', (SELECT count(*) FROM rckt_gala.award_votes v WHERE v.category_id = c.id AND v.nominee_id IS NULL),
                'writeIns', (
                    SELECT coalesce(jsonb_agg(jsonb_build_object('key', w.key, 'name', w.name, 'votes', w.votes, 'instagrams', w.instagrams)
                                              ORDER BY w.votes DESC, w.name), '[]'::jsonb)
                    FROM (
                        SELECT v.write_in_key AS key,
                               mode() WITHIN GROUP (ORDER BY v.write_in_name) AS name,
                               count(*) AS votes,
                               coalesce(jsonb_agg(DISTINCT v.write_in_instagram) FILTER (WHERE v.write_in_instagram IS NOT NULL), '[]'::jsonb) AS instagrams
                        FROM rckt_gala.award_votes v
                        WHERE v.category_id = c.id AND v.nominee_id IS NULL
                        GROUP BY v.write_in_key
                    ) w
                )
            ) ORDER BY c.sort_order, c.name), '[]'::jsonb)
            FROM rckt_gala.award_categories c
        ),
        'audit', jsonb_build_object(
            'voters', (SELECT count(DISTINCT voter_phone) FROM rckt_gala.award_votes),
            'votes', (SELECT count(*) FROM rckt_gala.award_votes),
            'verified', (
                SELECT count(DISTINCT v.voter_phone) FROM rckt_gala.award_votes v
                WHERE EXISTS (SELECT 1 FROM rckt_gala.orders o WHERE o.status = 'paid' AND (o.buyer_phone = v.voter_phone OR o.buyer_email = v.voter_email))
            ),
            'emailsWithManyPhones', (
                SELECT coalesce(jsonb_agg(jsonb_build_object('email', e.email, 'phones', e.phones) ORDER BY e.phones DESC), '[]'::jsonb)
                FROM (
                    SELECT voter_email AS email, count(DISTINCT voter_phone) AS phones
                    FROM rckt_gala.award_votes GROUP BY voter_email HAVING count(DISTINCT voter_phone) > 1
                    ORDER BY 2 DESC LIMIT 20
                ) e
            ),
            'topIps', (
                SELECT coalesce(jsonb_agg(jsonb_build_object('ip', i.ip, 'voters', i.voters, 'votes', i.votes) ORDER BY i.voters DESC), '[]'::jsonb)
                FROM (
                    SELECT ip, count(DISTINCT voter_phone) AS voters, count(*) AS votes
                    FROM rckt_gala.award_votes WHERE ip IS NOT NULL GROUP BY ip
                    ORDER BY 2 DESC LIMIT 10
                ) i
            )
        ),
        'generatedAt', now()
    ) INTO v_result;

    RETURN v_result;
END;
$$;

-- Painel: promove um nome livre a indicado da categoria e move os votos dele (mesma chave
-- normalizada) para o indicado. Reaproveita indicado já cadastrado com o mesmo nome.
-- Devolve {success, nomineeId, created (indicado novo?), moved (votos movidos)}.
CREATE OR REPLACE FUNCTION rckt_gala.award_promote_write_in(
    p_category_id UUID,
    p_normalized_name TEXT,
    p_name TEXT,
    p_subtitle TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = rckt_gala, public
AS $$
DECLARE
    v_name TEXT := regexp_replace(trim(coalesce(p_name, '')), '\s+', ' ', 'g');
    v_key TEXT := rckt_gala.award_normalize_name(p_normalized_name);
    v_nominee_id UUID;
    v_created BOOLEAN := false;
    v_moved INTEGER;
BEGIN
    IF v_name = '' OR char_length(v_name) > 120 THEN
        RETURN jsonb_build_object('success', false, 'error', 'Nome do indicado inválido (1 a 120 caracteres).');
    END IF;
    IF v_key IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'Nome livre inválido.');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM rckt_gala.award_categories WHERE id = p_category_id) THEN
        RETURN jsonb_build_object('success', false, 'error', 'Categoria não encontrada.');
    END IF;

    -- Serializa promoções na mesma categoria (dois cliques não criam o indicado duas vezes)
    PERFORM pg_advisory_xact_lock(hashtext('award_promote:' || p_category_id::TEXT));

    SELECT n.id INTO v_nominee_id
    FROM rckt_gala.award_nominees n
    WHERE n.category_id = p_category_id
      AND n.is_active
      AND rckt_gala.award_normalize_name(n.name) IN (v_key, rckt_gala.award_normalize_name(v_name))
    ORDER BY n.sort_order, n.created_at
    LIMIT 1;

    IF v_nominee_id IS NULL THEN
        INSERT INTO rckt_gala.award_nominees (category_id, name, subtitle, sort_order)
        VALUES (
            p_category_id, v_name, nullif(trim(coalesce(p_subtitle, '')), ''),
            (SELECT coalesce(max(sort_order), 0) + 1 FROM rckt_gala.award_nominees WHERE category_id = p_category_id)
        )
        RETURNING id INTO v_nominee_id;
        v_created := true;
    END IF;

    UPDATE rckt_gala.award_votes
    SET nominee_id = v_nominee_id, write_in_name = NULL, write_in_key = NULL, write_in_instagram = NULL
    WHERE category_id = p_category_id AND nominee_id IS NULL AND write_in_key = v_key;
    GET DIAGNOSTICS v_moved = ROW_COUNT;

    RETURN jsonb_build_object('success', true, 'nomineeId', v_nominee_id, 'created', v_created, 'moved', v_moved);
END;
$$;

-- ------------------------------------------------------------------------------
-- 11. PERMISSÕES: só o backend (Service Role) executa as funções
-- ------------------------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION rckt_gala.product_tickets_taken(UUID) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION rckt_gala.product_is_available(rckt_gala.ticket_products) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION rckt_gala.create_order(UUID, TEXT, TEXT, TEXT, TEXT[], TEXT, TEXT, INTEGER, INTEGER, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION rckt_gala.coupon_discount_cents(INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION rckt_gala.coupon_uses(UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION rckt_gala.coupon_check(TEXT, TEXT, UUID, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION rckt_gala.coupon_preview(TEXT, UUID, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION rckt_gala.confirm_payment(UUID, TEXT, INTEGER, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION rckt_gala.issue_courtesy_ticket(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION rckt_gala.check_in_ticket(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION rckt_gala.expire_stale_orders() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION rckt_gala.revoke_payment(UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION rckt_gala.admin_stats() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION rckt_gala.admin_search_orders(TEXT, TEXT, TIMESTAMP WITH TIME ZONE, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION rckt_gala.analytics_summary() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION rckt_gala.track_page_view(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION rckt_gala.analytics_traffic() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION rckt_gala.award_category_is_open(rckt_gala.award_categories) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION rckt_gala.cast_vote(TEXT, TEXT, TEXT, JSONB, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION rckt_gala.award_results() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION rckt_gala.award_vote_counts() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION rckt_gala.close_award_voting() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION rckt_gala.award_anonymize() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION rckt_gala.award_normalize_name(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION rckt_gala.award_promote_write_in(UUID, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION rckt_gala.product_tickets_taken(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION rckt_gala.product_is_available(rckt_gala.ticket_products) TO service_role;
GRANT EXECUTE ON FUNCTION rckt_gala.create_order(UUID, TEXT, TEXT, TEXT, TEXT[], TEXT, TEXT, INTEGER, INTEGER, TEXT, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION rckt_gala.coupon_discount_cents(INTEGER, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION rckt_gala.coupon_uses(UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION rckt_gala.coupon_check(TEXT, TEXT, UUID, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION rckt_gala.coupon_preview(TEXT, UUID, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION rckt_gala.confirm_payment(UUID, TEXT, INTEGER, TEXT, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION rckt_gala.issue_courtesy_ticket(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION rckt_gala.check_in_ticket(TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION rckt_gala.expire_stale_orders() TO service_role;
GRANT EXECUTE ON FUNCTION rckt_gala.revoke_payment(UUID, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION rckt_gala.admin_stats() TO service_role;
GRANT EXECUTE ON FUNCTION rckt_gala.admin_search_orders(TEXT, TEXT, TIMESTAMP WITH TIME ZONE, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION rckt_gala.analytics_summary() TO service_role;
GRANT EXECUTE ON FUNCTION rckt_gala.track_page_view(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN) TO service_role;
GRANT EXECUTE ON FUNCTION rckt_gala.analytics_traffic() TO service_role;
GRANT EXECUTE ON FUNCTION rckt_gala.award_category_is_open(rckt_gala.award_categories) TO service_role;
GRANT EXECUTE ON FUNCTION rckt_gala.cast_vote(TEXT, TEXT, TEXT, JSONB, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION rckt_gala.award_results() TO service_role;
GRANT EXECUTE ON FUNCTION rckt_gala.award_vote_counts() TO service_role;
GRANT EXECUTE ON FUNCTION rckt_gala.close_award_voting() TO service_role;
GRANT EXECUTE ON FUNCTION rckt_gala.award_anonymize() TO service_role;
GRANT EXECUTE ON FUNCTION rckt_gala.award_normalize_name(TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION rckt_gala.award_promote_write_in(UUID, TEXT, TEXT, TEXT) TO service_role;

-- ------------------------------------------------------------------------------
-- 12. PRODUTOS DO BRIEFING (Rocket Gala 26')
--     Rode uma vez. Depois edite preços/selos pelo painel /admin/products.
-- ------------------------------------------------------------------------------
INSERT INTO rckt_gala.ticket_products (slug, name, description, price_cents, card_price_cents, quantity, access, badge, compare_price_cents, sort_order)
VALUES
  ('gala',    'Rocket Gala',                 'Entrada na Rocket Gala (18/12) com jantar',            8990,  9490,  1, 'gala', NULL,                   NULL,  1),
  ('combo',   'Combo Rocket Gala + Rocket Day', 'Jantar de gala (18/12) + tarde de jogos com lanche e jantar (05/12)',           10000, 10590, 1, 'both', 'MAIS VANTAJOSO',       11980, 2),
  ('day',     'Rocket Day',                  'Tarde de jogos, comunhão e louvor (05/12, 14h às 23h) · café da tarde e jantar inclusos',                     2990,  3190,  1, 'day',  NULL,                   NULL,  3),
  ('gala_x3', 'Promoção 3 ingressos Rocket Gala', '3 entradas na Rocket Gala (18/12) com jantar',   22500, 23690, 3, 'gala', 'VENHA COM A GALERA',   26970, 4)
ON CONFLICT (slug) DO NOTHING;

-- ------------------------------------------------------------------------------
-- 12b. CATEGORIAS DA PREMIAÇÃO (Troféu Rocket 26')
--      13 votadas online até 14/12 + 4 decididas na festa. Indicados entram pelo painel.
-- ------------------------------------------------------------------------------
INSERT INTO rckt_gala.award_categories (slug, name, description, group_label, kind, sort_order, voting_closes_at)
VALUES
  ('melhor_ator',            'Melhor Ator',                      'Aquele(a) que é querido(a) por todo mundo! Está sempre rodeado(a) de amigos e é alguém com quem todos podem contar.',                                   'Melhor Ator / Atriz',                 'online',  1, '2026-12-14 23:59:59-03'),
  ('melhor_atriz',           'Melhor Atriz',                     'Aquele(a) que é querido(a) por todo mundo! Está sempre rodeado(a) de amigos e é alguém com quem todos podem contar.',                                   'Melhor Ator / Atriz',                 'online',  2, '2026-12-14 23:59:59-03'),
  ('melhor_dupla_masc',      'Melhor Dupla em Cena (masculina)', 'Aquela dupla que é praticamente uma só pessoa! Quando um aparece, o outro não deve estar muito longe.',                                                 'Melhor Dupla em Cena',                'online',  3, '2026-12-14 23:59:59-03'),
  ('melhor_dupla_fem',       'Melhor Dupla em Cena (feminina)',  'Aquela dupla que é praticamente uma só pessoa! Quando um aparece, o outro não deve estar muito longe.',                                                 'Melhor Dupla em Cena',                'online',  4, '2026-12-14 23:59:59-03'),
  ('ator_revelacao',         'Ator Revelação',                   'Quem se destacou pela presença e participação: sempre nos cultos, nos GCs, servindo e junto com a galera.',                                            'Ator / Atriz Revelação',              'online',  5, '2026-12-14 23:59:59-03'),
  ('atriz_revelacao',        'Atriz Revelação',                  'Quem se destacou pela presença e participação: sempre nos cultos, nos GCs, servindo e junto com a galera.',                                            'Ator / Atriz Revelação',              'online',  6, '2026-12-14 23:59:59-03'),
  ('ator_coadjuvante',       'Melhor Ator Coadjuvante',          'Quem faz a cena acontecer! Está sempre disposto(a) a servir e colocar a mão na massa, em qualquer área.',                                              'Melhor Ator / Atriz Coadjuvante',     'online',  7, '2026-12-14 23:59:59-03'),
  ('atriz_coadjuvante',      'Melhor Atriz Coadjuvante',         'Quem faz a cena acontecer! Está sempre disposto(a) a servir e colocar a mão na massa, em qualquer área.',                                              'Melhor Ator / Atriz Coadjuvante',     'online',  8, '2026-12-14 23:59:59-03'),
  ('melhor_direcao_masc',    'Melhor Direção (masculina)',       'O(a) líder que inspira pelo exemplo: cuida, orienta, caminha junto e é referência para todos.',                                                         'Melhor Direção',                      'online',  9, '2026-12-14 23:59:59-03'),
  ('melhor_direcao_fem',     'Melhor Direção (feminina)',        'O(a) líder que inspira pelo exemplo: cuida, orienta, caminha junto e é referência para todos.',                                                         'Melhor Direção',                      'online', 10, '2026-12-14 23:59:59-03'),
  ('direcao_revelacao_masc', 'Direção Revelação (masculina)',    'O(a) líder que começou há pouco tempo e já faz diferença! Cresceu muito este ano e mostrou que nasceu pra cuidar de pessoas.',                        'Direção Revelação',                   'online', 11, '2026-12-14 23:59:59-03'),
  ('direcao_revelacao_fem',  'Direção Revelação (feminina)',     'O(a) líder que começou há pouco tempo e já faz diferença! Cresceu muito este ano e mostrou que nasceu pra cuidar de pessoas.',                        'Direção Revelação',                   'online', 12, '2026-12-14 23:59:59-03'),
  ('melhor_hit',             'Melhor Hit do Ano',                'A música que não saiu do repeat! A mais pedida e cantada pela galera. Se tocou, todo mundo sabe cantar!',                                             NULL,                                  'online', 13, '2026-12-14 23:59:59-03'),
  ('melhor_figurino',        'Melhor Figurino',                  'O look mais impecável do tapete vermelho.',                                                                                                            NULL,                                  'live',   14, NULL),
  ('melhor_performance',     'Melhor Performance',               'O suspeito que melhor encarnou o personagem nos cultos.',                                                                                              NULL,                                  'live',   15, NULL),
  ('melhor_producao',        'Melhor Produção',                  'Quem levou mais visitantes, contando as estrelas do jogo.',                                                                                            NULL,                                  'live',   16, NULL),
  ('melhor_filme',           'Melhor Filme (Detetives do Ano)',  'A equipe que achou o Troféu Rocket. É o último prêmio da noite.',                                                                                      NULL,                                  'live',   17, NULL)
ON CONFLICT (slug) DO NOTHING;

-- Categorias de dupla: o votante escolhe duas pessoas e não há "Outra pessoa". Só aplica enquanto a
-- categoria não tem voto, para rodar este arquivo de novo não desfazer ajustes feitos no painel.
UPDATE rckt_gala.award_categories c SET pick_count = 2, allow_write_in = false
WHERE c.slug IN ('melhor_dupla_masc', 'melhor_dupla_fem')
  AND NOT EXISTS (SELECT 1 FROM rckt_gala.award_votes v WHERE v.category_id = c.id);

-- ------------------------------------------------------------------------------
-- 12c. CUPOM INICIAL (Rocket Gala 26'): 20% nos ingressos da Gala só para quem comprou o Day, sem validade e sem limite de usos.
--      Só entra com a tabela vazia: renomear ou pausar o cupom em /admin/products não o recria ao rodar
--      este arquivo de novo. Mas se a tabela ficar VAZIA (todos os cupons excluídos) e o script rodar
--      outra vez, o GALA20OFF volta. Código, percentual e regras ficam no painel.
-- ------------------------------------------------------------------------------
INSERT INTO rckt_gala.coupons (code, percent_off, applies_to_access, requires_day_buyer)
SELECT 'GALA20OFF', 20, 'gala', true
WHERE NOT EXISTS (SELECT 1 FROM rckt_gala.coupons);

-- ------------------------------------------------------------------------------
-- 13. PERMISSÕES DO SCHEMA: o backend (service_role) precisa enxergar as tabelas
-- ------------------------------------------------------------------------------
GRANT ALL ON ALL TABLES IN SCHEMA rckt_gala TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA rckt_gala TO service_role;
