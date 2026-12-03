-- ==============================================================================
-- Migração: votação da premiação (Troféu Rocket 26') — 02/12/2026
--   - award_categories, award_nominees, award_votes (RLS sem políticas, como o resto)
--   - award_category_is_open(), cast_vote() (cédula atômica, um voto por WhatsApp por categoria)
--   - award_results() (apuração + auditoria), award_vote_counts(), close_award_voting(), award_anonymize() (LGPD pós-Gala)
--   - seed: 13 categorias online (até 14/12 23:59 BRT) + 4 decididas na festa
-- Rode no SQL Editor do Supabase (Ctrl+A, Ctrl+Enter). Idempotente: pode rodar mais de uma vez.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Tabelas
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
    voting_closes_at TIMESTAMP WITH TIME ZONE
);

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
CREATE TABLE IF NOT EXISTS rckt_gala.award_votes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    category_id UUID NOT NULL REFERENCES rckt_gala.award_categories(id),
    nominee_id UUID NOT NULL REFERENCES rckt_gala.award_nominees(id),
    voter_name TEXT NOT NULL,
    voter_phone TEXT NOT NULL,                     -- só dígitos: chave de unicidade por categoria
    voter_email TEXT NOT NULL,
    ip TEXT,                                       -- auditoria (vários votantes no mesmo IP)
    UNIQUE (voter_phone, category_id)
);

CREATE INDEX IF NOT EXISTS idx_award_votes_category_nominee ON rckt_gala.award_votes (category_id, nominee_id);
CREATE INDEX IF NOT EXISTS idx_award_votes_email ON rckt_gala.award_votes (voter_email);
CREATE INDEX IF NOT EXISTS idx_award_votes_ip ON rckt_gala.award_votes (ip);

-- ------------------------------------------------------------------------------
-- 2. RLS: nenhuma política pública (acesso só pelo backend com Service Role)
-- ------------------------------------------------------------------------------
ALTER TABLE rckt_gala.award_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE rckt_gala.award_nominees ENABLE ROW LEVEL SECURITY;
ALTER TABLE rckt_gala.award_votes ENABLE ROW LEVEL SECURITY;

-- ------------------------------------------------------------------------------
-- 3. Funções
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

-- Contagem agregada no banco (o painel nunca carrega os votos um a um)
CREATE OR REPLACE FUNCTION rckt_gala.award_vote_counts()
RETURNS TABLE (category_id UUID, nominee_id UUID, votes BIGINT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = rckt_gala, public
AS $$
    SELECT v.category_id, v.nominee_id, count(*) AS votes
    FROM rckt_gala.award_votes v
    GROUP BY v.category_id, v.nominee_id;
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
    SET voter_name = '', voter_email = '', ip = NULL,
        voter_phone = 'anon:' || md5(voter_phone)
    WHERE voter_phone NOT LIKE 'anon:%';
    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count;
END;
$$;

-- Grava a cédula inteira de uma vez. p_votes = [{"categoryId": uuid, "nomineeId": uuid}, ...]
-- Um voto por telefone por categoria: repetir devolve already_voted (nunca sobrescreve).
-- Categoria fechada/inexistente ou indicado inválido entram em rejected.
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
    v_inserted INTEGER;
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
        IF NOT (coalesce(v_item->>'categoryId', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
           OR NOT (coalesce(v_item->>'nomineeId', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') THEN
            v_rejected := v_rejected || coalesce(v_item->>'categoryId', '?');
            CONTINUE;
        END IF;
        v_category_id := (v_item->>'categoryId')::UUID;
        v_nominee_id := (v_item->>'nomineeId')::UUID;

        SELECT * INTO v_category FROM rckt_gala.award_categories WHERE id = v_category_id;
        IF NOT FOUND OR NOT rckt_gala.award_category_is_open(v_category) THEN
            v_rejected := v_rejected || v_category_id::TEXT;
            CONTINUE;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM rckt_gala.award_nominees WHERE id = v_nominee_id AND category_id = v_category_id AND is_active) THEN
            v_rejected := v_rejected || v_category_id::TEXT;
            CONTINUE;
        END IF;

        INSERT INTO rckt_gala.award_votes (category_id, nominee_id, voter_name, voter_phone, voter_email, ip)
        VALUES (v_category_id, v_nominee_id, v_name, v_phone, v_email, nullif(trim(coalesce(p_ip, '')), ''))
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
                'total', (SELECT count(*) FROM rckt_gala.award_votes v WHERE v.category_id = c.id),
                'nominees', (
                    SELECT coalesce(jsonb_agg(jsonb_build_object('id', nv.id, 'name', nv.name, 'subtitle', nv.subtitle, 'isActive', nv.is_active, 'votes', nv.votes)
                                              ORDER BY nv.votes DESC, nv.sort_order, nv.name), '[]'::jsonb)
                    FROM (
                        SELECT n.id, n.name, n.subtitle, n.is_active, n.sort_order,
                               (SELECT count(*) FROM rckt_gala.award_votes v WHERE v.nominee_id = n.id) AS votes
                        FROM rckt_gala.award_nominees n WHERE n.category_id = c.id
                    ) nv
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
-- 4. Categorias (não altera as que já existem: edite pelo painel /admin/votacao)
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

-- ------------------------------------------------------------------------------
-- 5. Permissões: só o backend (Service Role) executa e enxerga as tabelas
-- ------------------------------------------------------------------------------
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA rckt_gala FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA rckt_gala TO service_role;
GRANT ALL ON ALL TABLES IN SCHEMA rckt_gala TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA rckt_gala TO service_role;
