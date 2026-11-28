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
--   tickets          → um ingresso POR PESSOA (a promo de 3 gera 3 tickets)
--   notification_logs→ auditoria de e-mails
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
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'expired', 'cancelled', 'duplicate')),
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
    notes TEXT
);

CREATE INDEX IF NOT EXISTS idx_orders_status ON rckt_gala.orders (status);
CREATE INDEX IF NOT EXISTS idx_orders_product ON rckt_gala.orders (product_id, status);
CREATE INDEX IF NOT EXISTS idx_orders_email ON rckt_gala.orders (buyer_email);
CREATE INDEX IF NOT EXISTS idx_orders_phone ON rckt_gala.orders (buyer_phone);
CREATE INDEX IF NOT EXISTS idx_orders_created ON rckt_gala.orders (created_at DESC);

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
    kind TEXT NOT NULL,                 -- ticket | test | usage | order
    message TEXT NOT NULL,
    email TEXT,
    order_id UUID REFERENCES rckt_gala.orders(id) ON DELETE SET NULL,
    error_code TEXT,
    meta JSONB
);

CREATE INDEX IF NOT EXISTS idx_notification_logs_created_at ON rckt_gala.notification_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notification_logs_level ON rckt_gala.notification_logs (level);

-- ------------------------------------------------------------------------------
-- 5. RLS: nenhuma política pública. Todo acesso passa pelo backend (Service Role).
-- ------------------------------------------------------------------------------
ALTER TABLE rckt_gala.ticket_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE rckt_gala.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE rckt_gala.tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE rckt_gala.notification_logs ENABLE ROW LEVEL SECURITY;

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
-- 7. CRIAR PEDIDO (atômico, com reserva de vaga por N minutos)
--    Reaproveita um pedido pendente do mesmo e-mail + produto ainda dentro da reserva.
-- ------------------------------------------------------------------------------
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
    p_payment_method TEXT DEFAULT 'pix'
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
    v_amount INTEGER;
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
    FROM unnest(coalesce(p_attendee_names, '{{}}')) AS n
    WHERE trim(coalesce(n, '')) <> '';
    IF v_names IS NULL OR array_length(v_names, 1) IS NULL THEN
        v_names := ARRAY[trim(p_buyer_name)];
    END IF;
    IF array_length(v_names, 1) <> v_product.quantity THEN
        RETURN jsonb_build_object('success', false, 'error', 'attendee_names_required', 'expected', v_product.quantity);
    END IF;

    -- Libera reservas vencidas
    UPDATE rckt_gala.orders SET status = 'expired'
    WHERE status = 'pending' AND reserved_until IS NOT NULL AND reserved_until <= now();

    -- Reaproveita pedido pendente válido do mesmo comprador para o mesmo produto
    SELECT id, amount_cents, reserved_until, checkout_url, pix_code, provider_ref, payment_method
    INTO v_order
    FROM rckt_gala.orders
    WHERE status = 'pending' AND product_id = p_product_id AND buyer_email = v_email
      AND reserved_until > now()
    ORDER BY created_at DESC
    LIMIT 1;

    IF FOUND THEN
        -- Trocou de Pix para cartão (ou vice-versa): mantém a reserva, mas gera uma cobrança nova
        IF v_order.payment_method <> v_method THEN
            UPDATE rckt_gala.orders
            SET payment_method = v_method, amount_cents = v_amount,
                pix_code = NULL, checkout_url = NULL, provider_ref = NULL, attendee_names = v_names
            WHERE id = v_order.id
            RETURNING id, amount_cents, reserved_until INTO v_order;

            RETURN jsonb_build_object(
                'success', true, 'reused', false,
                'order_id', v_order.id,
                'amount_cents', v_order.amount_cents,
                'payment_method', v_method,
                'reserved_until', v_order.reserved_until,
                'checkout_url', null, 'pix_code', null, 'provider_ref', null,
                'product_name', v_product.name,
                'quantity', v_product.quantity
            );
        END IF;

        RETURN jsonb_build_object(
            'success', true, 'reused', true,
            'order_id', v_order.id,
            'amount_cents', v_order.amount_cents,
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
        attendee_names, quantity, access, kind, amount_cents, payment_method, status, reserved_until, provider
    ) VALUES (
        v_product.id, trim(p_buyer_name), v_phone, v_email, p_age, nullif(trim(coalesce(p_instagram, '')), ''),
        coalesce(nullif(trim(p_source), ''), 'direct'),
        v_names, v_product.quantity, v_product.access, 'paid', v_amount, v_method, 'pending',
        now() + make_interval(mins => p_reservation_minutes), p_provider
    )
    RETURNING id, amount_cents, reserved_until INTO v_order;

    RETURN jsonb_build_object(
        'success', true, 'reused', false,
        'order_id', v_order.id,
        'amount_cents', v_order.amount_cents,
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
-- 11. PERMISSÕES: só o backend (Service Role) executa as funções
-- ------------------------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION rckt_gala.product_tickets_taken(UUID) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION rckt_gala.product_is_available(rckt_gala.ticket_products) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION rckt_gala.create_order(UUID, TEXT, TEXT, TEXT, TEXT[], TEXT, TEXT, INTEGER, INTEGER, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION rckt_gala.confirm_payment(UUID, TEXT, INTEGER, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION rckt_gala.issue_courtesy_ticket(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION rckt_gala.check_in_ticket(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION rckt_gala.product_tickets_taken(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION rckt_gala.product_is_available(rckt_gala.ticket_products) TO service_role;
GRANT EXECUTE ON FUNCTION rckt_gala.create_order(UUID, TEXT, TEXT, TEXT, TEXT[], TEXT, TEXT, INTEGER, INTEGER, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION rckt_gala.confirm_payment(UUID, TEXT, INTEGER, TEXT, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION rckt_gala.issue_courtesy_ticket(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION rckt_gala.check_in_ticket(TEXT, TEXT) TO service_role;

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
-- 13. PERMISSÕES DO SCHEMA: o backend (service_role) precisa enxergar as tabelas
-- ------------------------------------------------------------------------------
GRANT ALL ON ALL TABLES IN SCHEMA rckt_gala TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA rckt_gala TO service_role;
