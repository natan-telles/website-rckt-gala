-- ==============================================================================
-- Migração: pagamento com cartão (Mercado Pago Checkout Pro) e preço por forma de pagamento
-- Rode no SQL Editor do Supabase (Ctrl+A, Ctrl+Enter). Idempotente: pode rodar mais de uma vez.
-- ==============================================================================

ALTER TABLE rckt_gala.ticket_products
    ADD COLUMN IF NOT EXISTS card_price_cents INTEGER CHECK (card_price_cents IS NULL OR card_price_cents > 0);

ALTER TABLE rckt_gala.orders
    ADD COLUMN IF NOT EXISTS payment_method TEXT NOT NULL DEFAULT 'pix' CHECK (payment_method IN ('pix', 'card'));

-- Preços no cartão aprovados (taxa de 4,98% embutida, arredondado para ,90)
UPDATE rckt_gala.ticket_products SET card_price_cents = 9490  WHERE slug = 'gala'    AND card_price_cents IS NULL;
UPDATE rckt_gala.ticket_products SET card_price_cents = 10590 WHERE slug = 'combo'   AND card_price_cents IS NULL;
UPDATE rckt_gala.ticket_products SET card_price_cents = 3190  WHERE slug = 'day'     AND card_price_cents IS NULL;
UPDATE rckt_gala.ticket_products SET card_price_cents = 23690 WHERE slug = 'gala_x3' AND card_price_cents IS NULL;

-- A assinatura da função muda (novo parâmetro): remove a antiga para não ficar ambígua
DROP FUNCTION IF EXISTS rckt_gala.create_order(UUID, TEXT, TEXT, TEXT, TEXT[], TEXT, TEXT, INTEGER, INTEGER, TEXT);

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

GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA rckt_gala TO service_role;
