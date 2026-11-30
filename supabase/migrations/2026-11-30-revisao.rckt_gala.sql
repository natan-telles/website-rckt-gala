-- ==============================================================================
-- Migração: revisão de 30/11/2026
--   - status 'refunded' (estorno/chargeback cancela pedido e ingressos)
--   - orders.gateway_checked_at (limita consultas ao Mercado Pago no polling)
--   - expire_stale_orders(): marca reservas vencidas sem depender de nova compra
--   - create_order(): devolve a cobrança antiga ao trocar Pix <-> cartão (para cancelar no gateway)
--   - admin_stats(), analytics_summary(), admin_search_orders(): agregação e paginação no banco
-- Rode no SQL Editor do Supabase (Ctrl+A, Ctrl+Enter). Idempotente: pode rodar mais de uma vez.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Colunas e status
-- ------------------------------------------------------------------------------
ALTER TABLE rckt_gala.orders DROP CONSTRAINT IF EXISTS orders_status_check;
ALTER TABLE rckt_gala.orders
    ADD CONSTRAINT orders_status_check CHECK (status IN ('pending', 'paid', 'expired', 'cancelled', 'duplicate', 'refunded'));
ALTER TABLE rckt_gala.orders ADD COLUMN IF NOT EXISTS gateway_checked_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE rckt_gala.orders ADD COLUMN IF NOT EXISTS refunded_at TIMESTAMP WITH TIME ZONE;

-- ------------------------------------------------------------------------------
-- 2. Reservas vencidas viram 'expired' (chamada pelo site antes de listar/confirmar)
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
-- 3. Estorno / chargeback: pedido vira 'refunded' e os ingressos deixam de valer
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
-- 4. create_order: ao trocar Pix <-> cartão, devolve a cobrança antiga para o site cancelar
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

    -- Reaproveita pedido pendente válido do mesmo comprador para o mesmo produto
    SELECT id, amount_cents, reserved_until, checkout_url, pix_code, provider_ref, payment_method
    INTO v_order
    FROM rckt_gala.orders
    WHERE status = 'pending' AND product_id = p_product_id AND buyer_email = v_email
      AND reserved_until > now()
    ORDER BY created_at DESC
    LIMIT 1;

    IF FOUND THEN
        -- Trocou de Pix para cartão (ou vice-versa): mantém a reserva, mas gera uma cobrança nova.
        -- A cobrança antiga é devolvida para o site cancelar no gateway (evita pagamento duplo).
        IF v_order.payment_method <> v_method THEN
            v_prev_ref := v_order.provider_ref;
            v_prev_method := v_order.payment_method;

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
                'previous_provider_ref', v_prev_ref,
                'previous_payment_method', v_prev_method,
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
-- 5. Painel: resumo do topo da tela de pedidos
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
-- 6. Painel: busca paginada de pedidos (com ingressos), filtrada no banco
--    p_before = created_at do último pedido da página anterior (cursor)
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
-- 7. Métricas (tela /admin/analytics) agregadas no banco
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
-- 8. Permissões: só o backend (Service Role) executa
-- ------------------------------------------------------------------------------
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA rckt_gala FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA rckt_gala TO service_role;
