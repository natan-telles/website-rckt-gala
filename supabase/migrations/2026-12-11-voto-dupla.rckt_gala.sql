-- ==============================================================================
-- Migração: voto em dupla na premiação — 11/12/2026
--   - award_categories.pick_count (1 = padrão, 2 = o votante escolhe duas pessoas)
--   - award_votes.nominee2_id: o par fica na mesma linha, em ordem canônica
--     (nominee2_id > nominee_id), então (A, B) = (B, A). Votos antigos (só nominee_id) seguem válidos
--   - cast_vote(): categoria de dupla exige {categoryId, nomineeIds: [uuid, uuid]} (2 indicados
--     ativos, distintos, da categoria) e rejeita nomineeId único e nome livre
--   - award_results(): votes por indicado = participações em pares; novos pickCount e pairs
--   - award_vote_counts(): conta as duas pessoas do par (mesma assinatura)
--   - Categorias melhor_dupla_masc e melhor_dupla_fem passam a pick_count = 2, sem "Outra pessoa"
-- Rode no SQL Editor do Supabase (Ctrl+A, Ctrl+Enter). Idempotente: pode rodar mais de uma vez.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Colunas, restrições e índice
-- ------------------------------------------------------------------------------
ALTER TABLE rckt_gala.award_categories ADD COLUMN IF NOT EXISTS pick_count INTEGER NOT NULL DEFAULT 1 CHECK (pick_count IN (1, 2));
ALTER TABLE rckt_gala.award_votes ADD COLUMN IF NOT EXISTS nominee2_id UUID REFERENCES rckt_gala.award_nominees(id);
ALTER TABLE rckt_gala.award_votes DROP CONSTRAINT IF EXISTS award_votes_target_check;
ALTER TABLE rckt_gala.award_votes ADD CONSTRAINT award_votes_target_check CHECK (
    (nominee2_id IS NULL AND (
        (nominee_id IS NOT NULL AND write_in_name IS NULL AND write_in_key IS NULL AND write_in_instagram IS NULL)
        OR (nominee_id IS NULL AND write_in_name IS NOT NULL AND write_in_key IS NOT NULL AND char_length(write_in_name) BETWEEN 3 AND 80)
    ))
    OR (nominee_id IS NOT NULL AND nominee2_id > nominee_id AND write_in_name IS NULL AND write_in_key IS NULL AND write_in_instagram IS NULL)
);
CREATE INDEX IF NOT EXISTS idx_award_votes_category_pair ON rckt_gala.award_votes (category_id, nominee_id, nominee2_id);

-- Categorias de dupla. Por slug (nunca por group_label). Votos avulsos já gravados continuam
-- valendo e aparecem na apuração como "(voto avulso)". Só vale para quem ainda está em pick_count = 1
-- (rodar de novo não desfaz o que o painel mudar depois, exceto voltar a 1).
UPDATE rckt_gala.award_categories SET pick_count = 2, allow_write_in = false
WHERE slug IN ('melhor_dupla_masc', 'melhor_dupla_fem') AND pick_count = 1;

-- ------------------------------------------------------------------------------
-- 2. Funções (CREATE OR REPLACE: assinaturas inalteradas, permissões preservadas)
-- ------------------------------------------------------------------------------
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

-- ------------------------------------------------------------------------------
-- 3. Permissões: só o backend (Service Role) executa e enxerga as tabelas
-- ------------------------------------------------------------------------------
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA rckt_gala FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA rckt_gala TO service_role;
GRANT ALL ON ALL TABLES IN SCHEMA rckt_gala TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA rckt_gala TO service_role;
