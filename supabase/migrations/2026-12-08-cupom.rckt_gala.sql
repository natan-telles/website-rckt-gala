-- ==============================================================================
-- Migração: cupom de desconto da Rocket Gala — 08/12/2026
--   - coupons: cupons percentuais (código em maiúsculas, ativo, escopo por acesso, validade, limite de usos)
--   - orders.coupon_id / coupon_code / discount_cents: orders.amount_cents guarda o valor JÁ com desconto
--   - coupon_discount_cents(), coupon_uses(), coupon_check(), coupon_preview()
--   - create_order(): novo parâmetro p_coupon_code (11 -> 12 argumentos); aplica o desconto sob o lock
--   - cupom inicial GALA20OFF (20%, só ingressos com acesso 'gala'), apenas se a tabela estiver vazia
--
-- ORDEM: rode esta migração PRIMEIRO e faça o deploy do site depois. O site só envia p_coupon_code
-- quando há cupom, então a compra normal funciona com a função nova ou com a antiga.
--
-- ROLLBACK: DROP FUNCTION IF EXISTS rckt_gala.create_order(UUID, TEXT, TEXT, TEXT, TEXT[], TEXT, TEXT,
--   INTEGER, INTEGER, TEXT, TEXT, TEXT); e recrie create_order como em 2026-11-30-revisao.rckt_gala.sql
--   (seção 4, linhas 88-233). Função recriada nasce com EXECUTE liberado para PUBLIC: logo depois,
--   reexecute o REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA rckt_gala FROM PUBLIC, anon, authenticated;
--   e o GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA rckt_gala TO service_role; do fecho desta migração
--   (últimas linhas do arquivo). A tabela e as colunas novas são inofensivas e podem ficar. Para
--   desligar só o cupom, pause-o em /admin/products.
--
-- Rode no SQL Editor do Supabase (Ctrl+A, Ctrl+Enter). Idempotente: pode rodar mais de uma vez.
-- ==============================================================================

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
    max_uses INTEGER CHECK (max_uses IS NULL OR max_uses >= 1)
);

-- Cupom usado no pedido (coupon_code é o snapshot de auditoria: sobrevive a renomear/excluir o cupom)
ALTER TABLE rckt_gala.orders ADD COLUMN IF NOT EXISTS coupon_id UUID REFERENCES rckt_gala.coupons(id) ON DELETE SET NULL;
ALTER TABLE rckt_gala.orders ADD COLUMN IF NOT EXISTS coupon_code TEXT;
ALTER TABLE rckt_gala.orders ADD COLUMN IF NOT EXISTS discount_cents INTEGER NOT NULL DEFAULT 0 CHECK (discount_cents >= 0);
CREATE INDEX IF NOT EXISTS idx_orders_coupon ON rckt_gala.orders (coupon_id) WHERE coupon_id IS NOT NULL;

-- ------------------------------------------------------------------------------
-- RLS: nenhuma política pública. Todo acesso passa pelo backend (Service Role).
-- ------------------------------------------------------------------------------
ALTER TABLE rckt_gala.coupons ENABLE ROW LEVEL SECURITY;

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
CREATE OR REPLACE FUNCTION rckt_gala.coupon_check(p_code TEXT, p_access TEXT, p_exclude_order UUID DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = rckt_gala, public
AS $$
DECLARE
    v_coupon RECORD;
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
    IF v_coupon.max_uses IS NOT NULL AND rckt_gala.coupon_uses(v_coupon.id, p_exclude_order) >= v_coupon.max_uses THEN
        RETURN jsonb_build_object('success', false, 'error', 'coupon_exhausted');
    END IF;

    RETURN jsonb_build_object('success', true, 'coupon_id', v_coupon.id, 'code', v_coupon.code, 'percent_off', v_coupon.percent_off);
END;
$$;

-- Prévia para o site (POST /api/coupons/validate): só leitura. Devolve o percentual e, para Pix e
-- cartão, o desconto e o total já calculados aqui (a tela não repete a fórmula). card = null
-- quando o ingresso não aceita cartão.
CREATE OR REPLACE FUNCTION rckt_gala.coupon_preview(p_code TEXT, p_product_id UUID)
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

    v_check := rckt_gala.coupon_check(p_code, v_product.access);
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
        v_coupon := rckt_gala.coupon_check(p_coupon_code, v_product.access, v_reuse_id);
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
-- 12c. CUPOM INICIAL (Rocket Gala 26'): 20% nos ingressos da Gala, sem validade e sem limite de usos.
--      Só entra com a tabela vazia: renomear ou pausar o cupom em /admin/products não o recria ao rodar
--      este arquivo de novo. Mas se a tabela ficar VAZIA (todos os cupons excluídos) e o script rodar
--      outra vez, o GALA20OFF volta. Código, percentual e regras ficam no painel.
-- ------------------------------------------------------------------------------
INSERT INTO rckt_gala.coupons (code, percent_off, applies_to_access)
SELECT 'GALA20OFF', 20, 'gala'
WHERE NOT EXISTS (SELECT 1 FROM rckt_gala.coupons);

-- ------------------------------------------------------------------------------
-- Permissões: só o backend (Service Role) executa e enxerga as tabelas
-- ------------------------------------------------------------------------------
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA rckt_gala FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA rckt_gala TO service_role;
GRANT ALL ON ALL TABLES IN SCHEMA rckt_gala TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA rckt_gala TO service_role;
