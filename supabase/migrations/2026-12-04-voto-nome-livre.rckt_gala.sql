-- ==============================================================================
-- Migração: voto com nome livre ("Outra pessoa") na premiação — 04/12/2026
--   - award_categories.allow_write_in (padrão true; só vale para kind = 'online')
--   - award_votes: nominee_id passa a aceitar NULL + write_in_name/key/instagram + CHECK + índice
--   - award_normalize_name() (sem acento/minúsculo), cast_vote() aceita {writeIn, writeInInstagram}
--     e casa automaticamente com indicado ativo de mesmo nome
--   - award_results() devolve allowWriteIn, writeInVotes e writeIns agrupados por grafia
--   - award_anonymize() também apaga o @ do nome livre
--   - award_promote_write_in(): painel promove um nome livre a indicado e move os votos
-- Rode no SQL Editor do Supabase (Ctrl+A, Ctrl+Enter). Idempotente: pode rodar mais de uma vez.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Colunas e restrições
-- ------------------------------------------------------------------------------
ALTER TABLE rckt_gala.award_categories ADD COLUMN IF NOT EXISTS allow_write_in BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE rckt_gala.award_votes ALTER COLUMN nominee_id DROP NOT NULL;
ALTER TABLE rckt_gala.award_votes
    ADD COLUMN IF NOT EXISTS write_in_name TEXT,       -- como o votante digitou
    ADD COLUMN IF NOT EXISTS write_in_key TEXT,        -- award_normalize_name(write_in_name)
    ADD COLUMN IF NOT EXISTS write_in_instagram TEXT;  -- sem @, minúsculo, opcional
ALTER TABLE rckt_gala.award_votes DROP CONSTRAINT IF EXISTS award_votes_target_check;
ALTER TABLE rckt_gala.award_votes ADD CONSTRAINT award_votes_target_check CHECK (
    (nominee_id IS NOT NULL AND write_in_name IS NULL AND write_in_key IS NULL AND write_in_instagram IS NULL)
    OR (nominee_id IS NULL AND write_in_name IS NOT NULL AND write_in_key IS NOT NULL AND char_length(write_in_name) BETWEEN 3 AND 80)
);
CREATE INDEX IF NOT EXISTS idx_award_votes_write_in ON rckt_gala.award_votes (category_id, write_in_key) WHERE write_in_key IS NOT NULL;

-- ------------------------------------------------------------------------------
-- 2. Funções
-- ------------------------------------------------------------------------------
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
        v_write_in := NULL;
        v_key := NULL;
        v_insta := NULL;

        SELECT * INTO v_category FROM rckt_gala.award_categories WHERE id = v_category_id;
        IF NOT FOUND OR NOT rckt_gala.award_category_is_open(v_category) THEN
            v_rejected := v_rejected || v_category_id::TEXT;
            CONTINUE;
        END IF;

        IF v_item ? 'nomineeId' THEN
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

        INSERT INTO rckt_gala.award_votes (category_id, nominee_id, voter_name, voter_phone, voter_email, ip, write_in_name, write_in_key, write_in_instagram)
        VALUES (v_category_id, v_nominee_id, v_name, v_phone, v_email, nullif(trim(coalesce(p_ip, '')), ''), v_write_in, v_key, v_insta)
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
                'total', (SELECT count(*) FROM rckt_gala.award_votes v WHERE v.category_id = c.id),
                'nominees', (
                    SELECT coalesce(jsonb_agg(jsonb_build_object('id', nv.id, 'name', nv.name, 'subtitle', nv.subtitle, 'isActive', nv.is_active, 'votes', nv.votes)
                                              ORDER BY nv.votes DESC, nv.sort_order, nv.name), '[]'::jsonb)
                    FROM (
                        SELECT n.id, n.name, n.subtitle, n.is_active, n.sort_order,
                               (SELECT count(*) FROM rckt_gala.award_votes v WHERE v.nominee_id = n.id) AS votes
                        FROM rckt_gala.award_nominees n WHERE n.category_id = c.id
                    ) nv
                ),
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
-- 3. Permissões: só o backend (Service Role) executa e enxerga as tabelas
-- ------------------------------------------------------------------------------
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA rckt_gala FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA rckt_gala TO service_role;
GRANT ALL ON ALL TABLES IN SCHEMA rckt_gala TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA rckt_gala TO service_role;
