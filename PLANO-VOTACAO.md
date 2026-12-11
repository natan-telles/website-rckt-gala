# Plano técnico: votação da premiação (Troféu Rocket)

Gerado pelo agente Arquiteto em 02/12/2026 seguindo o playbook de contribuição. Substitui a versão inicial (ingresso como cédula) e incorpora as regras definidas pela organização.

## Regras de negócio (definidas em 02/12)

1. Todos podem votar, com ou sem ingresso.
2. Encerramento: 14/12/2026 (abre ao publicar).
3. Sem alteração de voto.
4. Resultado secreto, visível só no admin.
5. Cancelamento/estorno de ingresso não afeta voto.
6. Empate: decidido pela liderança (sistema só mostra contagem).
7. Categorias online: Melhor Ator / Atriz; Melhor Dupla em Cena (masc. e fem.); Ator / Atriz Revelação; Ator / Atriz Coadjuvante; Melhor Direção (masc. e fem.); Direção Revelação (masc. e fem.); Melhor Hit do Ano.
8. Decididas na festa (não votadas online): Melhor Figurino, Melhor Performance, Melhor Produção, Melhor Filme / Detetives do Ano.
9. Day × Gala não importa para o voto.

## Decisões de desenho

- **Identidade do votante:** nome + WhatsApp + e-mail obrigatórios. Chave de unicidade = WhatsApp normalizado (só dígitos) por categoria. Sem OTP. Ingresso desacoplado; a apuração pode marcar `verified` por JOIN em pedidos pagos (telefone/e-mail), só informativo.
- **Gênero:** categorias separadas (Melhor Ator e Melhor Atriz são duas linhas) com `group_label` para agrupar na UI.
- **Decididas na festa:** `kind = 'live'`, nunca aceitam voto, aparecem só como lista informativa.
- **Janela:** `is_active` + `voting_closes_at` por categoria (seed 14/12 23:59 BRT), espelhando `ticket_products`; `event.ts` guarda a data só para texto.
- **Voto em lote:** `cast_vote` grava a cédula inteira em uma transação, advisory lock por telefone, `ON CONFLICT DO NOTHING`, resposta idempotente (`recorded`, `already_voted`, `rejected`).
- **Rate limit:** por IP generoso (60/15 min, todos no salão saem pelo mesmo NAT) + por telefone (5/15 min). IP gravado no voto para auditoria.

## Banco (passo 1)

Arquivos: `supabase/schema.rckt_gala.sql` (seção "4b. PREMIAÇÃO", RLS na seção 5, função 10f, grants na 11, seed 12b), regenerar `supabase/schema.sql`, nova migration `supabase/migrations/2026-12-02-votacao.rckt_gala.sql`.

```sql
award_categories (id, created_at, slug UNIQUE, name, description, group_label,
  kind CHECK (kind IN ('online','live')) DEFAULT 'online',
  sort_order, is_active DEFAULT true, voting_closes_at)
award_nominees (id, created_at, category_id FK CASCADE, name, subtitle, image_url, sort_order, is_active)
award_votes (id, created_at, category_id FK, nominee_id FK,
  voter_name, voter_phone, voter_email, ip,
  UNIQUE (voter_phone, category_id))
-- índices: (category_id, nominee_id), (voter_email), (ip). RLS ENABLE sem políticas.
```

Funções (`SECURITY DEFINER`, JSONB):
- `award_category_is_open(c)` → `kind='online' AND is_active AND (closes IS NULL OR closes > now())`.
- `cast_vote(p_name, p_phone, p_email, p_votes JSONB, p_ip)` → normaliza como `create_order` (:228-229), valida, lock advisory por telefone, insere com ON CONFLICT, retorna `{success, status, recorded, already_voted, rejected}`.
- `award_results()` → por categoria: indicados com contagem e total; auditoria: votantes distintos, e-mails com mais de um telefone, top IPs, `verified`.
- Seed: 13 categorias online + 4 live, `ON CONFLICT (slug) DO NOTHING`. Indicados entram pelo admin.

## Tipos (passo 2)

`src/types/database.ts`: `AwardCategory`, `AwardNominee`, `AwardVote`, `AwardCategoryKind`, `PublicAwardCategory`, `CastVoteInput`, `CastVoteResult`, `AwardResults`.

## API pública (passo 3)

`src/app/api/votacao/route.ts`:
- GET: categorias online abertas + indicados ativos + live (nome/descrição), `closesAt`. Sem contagem.
- POST: valida nome (≥3), telefone (10-11 dígitos), e-mail, `votes` (UUIDs via `isUuid`), rate limit IP + telefone, `rpc('cast_vote')`, 200/409 como `api/admin/checkin/route.ts:84`.

## Página /votar (passo 4)

`src/app/votar/page.tsx` (Server Component + Suspense, molde `pedido/[orderId]/page.tsx:13-19`) e `src/components/VotingFlow.tsx` (client):
1. GET /api/votacao; se fechado → tela "encerrada em 14/12".
2. Passo 0: nome, WhatsApp (máscara de `FindOrderModal.tsx:29-43`), e-mail, consentimento curto.
3. Uma categoria por vez, cards de indicados (foto opcional, fallback inicial), anterior/próxima, pular.
4. Resumo → confirmar → POST → tela final com `recorded`/`already_voted`.
Textos em `src/lib/event.ts` bloco `AWARDS`. Visual `gala-frame`, `font-display`, `btn-carpet`. `sitemap.ts` ganha `/votar`.

## Admin (passo 5)

- `src/app/api/admin/votacao/route.ts` (CRUD categorias, molde `api/admin/products/route.ts`, GET com indicados aninhados e contagem).
- `src/app/api/admin/votacao/nominees/route.ts` (POST/PATCH/DELETE).
- `src/app/api/admin/votacao/results/route.ts` (GET → `award_results`, `checkAdminAuth`).
- `src/app/admin/votacao/page.tsx` (`AdminShell tab="votacao"`, molde `admin/products/page.tsx`): lista com badge aberta/fechada/na festa, Pausar/Ativar, "Encerrar votação", formulário inline, sub-lista de indicados, apuração com barras CSS + auditoria.
- `src/components/AdminNavTabs.tsx:8-16`: aba `{ href: '/admin/votacao', label: 'Premiação', shortLabel: 'Votos', Icon: Trophy }`.

## Etapa 2 (até 14/12 ou 18/12)

CTA e FAQ na landing (`page.tsx` perto de :310), link no e-mail (`email.ts:278`), QR de `/votar` no telão via `ShareSiteQrModal`, CSV da apuração (molde `isExport` em `api/admin/orders/route.ts:65`), fotos dos indicados por URL, `award_anonymize()` pós-Gala.

## Voto em dupla (11/12)

Categorias `melhor_dupla_masc` e `melhor_dupla_fem`: o votante escolhe **duas** pessoas, sem "Outra pessoa".
- Modelo: `award_categories.pick_count` (1|2) e `award_votes.nominee2_id`. O par fica na mesma linha, em ordem canônica (`nominee2_id > nominee_id`), então (A, B) = (B, A). `UNIQUE (voter_phone, category_id)` segue valendo. Voto antigo (só `nominee_id`) continua válido, sem backfill.
- `cast_vote` (assinatura igual): categoria de dupla exige `{categoryId, nomineeIds:[a,b]}` com 2 indicados ativos, distintos, da categoria; `nomineeId` único e nome livre vão para `rejected`.
- Apuração: ranking por **par** (`pairs`, b nulo = voto avulso antigo) e, abaixo, participações por pessoa (`nominees[].votes`, cada voto conta para as duas). `award_vote_counts` conta as duas pessoas; o total de cédulas da categoria no admin vem de contagem própria.
- Migration: `supabase/migrations/2026-12-11-voto-dupla.rckt_gala.sql` (atualiza as categorias por slug, nunca por `group_label`).
- Votos avulsos já gravados nessas categorias continuam contando e aparecem como "(voto avulso)".

## Riscos

1. Fraude por múltiplos WhatsApps: possível, custa chips; auditoria para a liderança.
2. Rate limit por IP no salão: limites generosos; se travar, aumentar e redeploy.
3. LGPD: dados pessoais de não-clientes; consentimento na tela e anonimizar após a Gala.
4. Voto parcial: telefone fica usado só nas categorias enviadas; pode voltar para as restantes.
5. `cacheComponents`: manter Suspense e ler docs do Next 16 antes.
6. Aba admin mobile pode estourar 375 px.
7. Sem upload de fotos: `public/img` ou link externo.
8. Prazo: fallback é admin só com CRUD e apuração via `SELECT award_results()` no SQL Editor.
9. Sem OTP, quem souber o WhatsApp de outra pessoa pode "queimar" o voto dela (votar antes, em nome dela). Aceito pela organização: o custo de um OTP por SMS/WhatsApp não compensa para o evento; a auditoria (e-mails com vários telefones, IPs) ajuda a identificar abuso e a liderança decide.

## Verificação

`npm run lint`, `npx tsc --noEmit`, migration no SQL Editor antes do deploy, teste manual: votar, repetir (already_voted), categoria fechada (rejected), apuração no admin.
