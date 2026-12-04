-- ==============================================================================
-- Migração: contagem de acessos do site (/admin/analytics) — 05/12/2026
--   - page_views: uma linha por sessão × página × dia (sem IP, sem user agent);
--     cidade/UF só entram quando o visitante aceita cookies (headers de geo da Vercel)
--   - track_page_view(): registra/incrementa a visita (idempotente por sessão × página × dia)
--   - analytics_traffic(): visitas, páginas vistas, por dia, por página, por origem,
--     por referrer, por UF e por cidade; apaga o que passou de 180 dias
-- Rode no SQL Editor do Supabase (Ctrl+A, Ctrl+Enter). Idempotente: pode rodar mais de uma vez.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Tabela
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
ALTER TABLE rckt_gala.page_views ENABLE ROW LEVEL SECURITY;

-- ------------------------------------------------------------------------------
-- 2. Funções
-- ------------------------------------------------------------------------------
-- Registra uma visita. p_count_hit = false quando o reenvio só acrescenta a geo (aceitou cookies).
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

-- Métricas de visitas (/admin/analytics). Visitas = sessões distintas; páginas vistas = soma de hits.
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
-- 3. Permissões: só o backend (Service Role) executa e enxerga as tabelas
-- ------------------------------------------------------------------------------
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA rckt_gala FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA rckt_gala TO service_role;
GRANT ALL ON ALL TABLES IN SCHEMA rckt_gala TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA rckt_gala TO service_role;
