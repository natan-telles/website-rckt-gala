# AGENTS.md — guia para agentes de IA

Site de ingressos da **Rocket Gala (18/12/2026)** e do **Rocket Day (05/12/2026)**, Rocket · Lagoinha SJC.
Loja direta: landing → checkout (Pix ou cartão) → ingressos com QR por pessoa → portaria com leitor.
Produção: https://www.rcktservice.stream (Vercel, projeto `website-rckt-gala`, deploy automático do `main`).

Leia este arquivo inteiro (é curto). Depois abra **só** os arquivos que a tarefa pede, usando a tabela
"Onde mexer". `README.md` e `DEPLOY.md` são para humanos: não leia a menos que a tarefa seja sobre deploy.

## Stack

- Next.js 16 (App Router, `cacheComponents: true`, Turbopack), React 19, TypeScript, Tailwind 4, shadcn/radix em `src/components/ui`.
- Supabase (Postgres) via Service Role **só no servidor** (`src/lib/supabase/admin.ts`). O browser nunca fala com o Supabase (`supabase/client.ts` e `server.ts` existem, mas nada os importa).
- Pagamentos: Mercado Pago (Pix via API Orders; cartão via Checkout Pro) e InfinitePay (legado). Contrato em `src/lib/payments/types.ts`.
- E-mail: Resend. PDF: `@react-pdf/renderer` (Node puro, fontes em `src/assets/fonts`). Animações: GSAP.
- Hospedagem: Vercel, região `gru1`. Não há testes automatizados; a verificação é lint + tsc + teste manual.

## Comandos

```
npm run dev          # http://localhost:3000 (sem .env.local abre em modo demonstração)
npm run lint         # ESLint com regras do React Compiler
npx tsc --noEmit     # tipos
npm run build        # só quando mexer em config, cache ou rotas
```

`npm run lint` e `npx tsc --noEmit` precisam passar antes de entregar. Rode os dois, sempre.

## Mapa do código (o que cada pasta faz)

| Caminho | Responsabilidade |
|---|---|
| `src/app/page.tsx` | Landing. Seções numeradas /01…/06, FAQ, tabela Gala × Day. Texto do evento vem de `lib/event.ts`, não daqui. |
| `src/app/pedido/[orderId]` | Página do pedido: Pix pendente (`PixPayment`) ou ingressos (`TicketsList`). |
| `src/app/pagamento/retorno` | Volta do Checkout Pro (cartão). Componente `PaymentReturn`. |
| `src/app/admin/*` | Painel: pedidos, `products` (preços/lotes), `checkin` (leitor QR), `votacao` (premiação: categorias, indicados, apuração), `analytics`, `logs`. Shell em `AdminShell`/`AdminNavTabs`. |
| `src/app/api/checkout` | Cria pedido + cobrança. `confirm/` = polling que confirma o pagamento. |
| `src/app/api/webhooks/mercadopago` | Webhook assinado. Chama `confirmOrderPayment` sem throttle; estorno/chargeback vira `revoke_payment`. |
| `src/app/api/admin/*` | Rotas do painel. Auth pelo header `x-admin-password` (`lib/admin-auth.ts`). `orders` pagina e filtra via SQL (`admin_search_orders`). |
| `src/app/api/{products,orders/lookup,unsubscribe}` | Públicas: catálogo, "meus ingressos" (nunca devolve códigos; POST reenvia ao e-mail do cadastro), descadastro (mantido por entregabilidade). |
| `src/app/votar` + `api/votacao` | Votação pública da premiação (Troféu Rocket). Um voto por WhatsApp por categoria, sem ingresso. GET lista categorias abertas sem contagem; POST chama `cast_vote`. Regra de abertura em `lib/awards.ts`, textos em `event.ts` (`AWARDS`). Plano e decisões em `PLANO-VOTACAO.md`. |
| `src/app/api/coupons/validate` + `api/admin/coupons` | Cupom de desconto da Gala. `validate` (pública, rate limit por IP) só **mostra** o desconto via RPC `coupon_preview`; quem aplica é `create_order` (SQL). Admin: CRUD + `send-email` (envio unitário). UI: `CouponsPanel` (em `/admin/products`), `CouponBanner` (landing com `?cupom=`), campo no `CheckoutModal`. Regras compartilhadas em `lib/coupons.ts`, textos em `event.ts` (`COUPON`). |
| `src/app/api/track` | Contagem de acessos (POST do `PageViewTracker`, sempre 204). Sem IP/UA; cidade/UF só se o visitante aceitou cookies (`CookieConsent`). Origem via `lib/traffic-source.ts`, geo via `lib/geo.ts`. Painel em `/admin/analytics`. |
| `src/lib/rate-limit.ts` | Limite de tentativas em memória por IP/pedido (login, lookup, polling). Aproximado na Vercel, suficiente para o evento. |
| `src/lib/event.ts` | **Fonte única** de datas, endereços, marca, idade mínima, parcelas, `ticketBranding()`. |
| `src/lib/products.ts` | Catálogo fixo usado só sem Supabase (modo demo). |
| `src/lib/payments/service.ts` | Orquestra confirmação: resolve pelo banco quando dá (pago, vencido, consulta < 30 s) → gateway → `confirm_payment` ou `revoke_payment` SQL → e-mail + PDF. |
| `src/lib/payments/mercadopago.ts` | Pix (Orders API) e cartão (Checkout Pro), assinatura de webhook, detecção de estorno, `cancelCheckout` na troca de método. |
| `src/lib/notifications/email.ts` | Templates de e-mail (ingresso e cupom). `log.ts` audita envios, `usage.ts` cota do Resend. |
| `src/lib/tickets/pdf.tsx` | PDF dos ingressos (uma página por pessoa). `kinds.ts` = cores/prefixos por tipo. |
| `src/lib/admin-auth.ts` / `admin-session.ts` | Servidor: `admin` vs `checkin`. Cliente: senha no sessionStorage. |
| `src/lib/app-url.ts` | URL pública (links de e-mail/webhook). `APP_URL` > `NEXT_PUBLIC_APP_URL` > origem da request. |
| `src/types/database.ts` | Tipos que espelham o schema SQL. Mudou o banco → mude aqui. |
| `supabase/schema.sql` | Banco completo no schema `public` (projeto novo). |
| `supabase/schema.rckt_gala.sql` | **Mesma coisa** no schema `rckt_gala` (produção usa este, junto do Baile). |
| `supabase/migrations/` | Alterações incrementais para bancos já existentes, idempotentes. |

## Onde mexer, por tipo de tarefa

| Tarefa | Arquivos |
|---|---|
| Mudar data, local, horário, idade mínima, WhatsApp, parcelas | `src/lib/event.ts` |
| Texto da landing / FAQ / seções | `src/app/page.tsx` (+ `MysterySection.tsx`, `HeroCurtain.tsx`) |
| Preço, nome, selo, lote, capacidade de ingresso | **Nenhum arquivo**: é dado, edite em `/admin/products`. Defaults iniciais ficam no SQL. |
| Regra de negócio (reserva, emissão, check-in, cortesia) | SQL primeiro (`schema.sql` **e** `schema.rckt_gala.sql` **e** uma migration), depois `types/database.ts`, depois quem chama. |
| Fluxo de pagamento / novo gateway | `lib/payments/types.ts` → implementar → registrar em `lib/payments/index.ts` |
| E-mail | `lib/notifications/email.ts`; teste por `/admin` → "Enviar e-mail de teste" |
| PDF do ingresso | `lib/tickets/pdf.tsx` (fontes self-hosted; não use `next/font` aqui) |
| Painel admin | `src/app/admin/<tela>/page.tsx` + `src/app/api/admin/<rota>/route.ts` |
| Cupom: código, %, escopo, validade, limite de usos, link e mensagem de WhatsApp | **Nenhum arquivo**: é dado, edite em `/admin/products` (seção "Cupons de desconto"). A conta do desconto (centavos exatos, sobre o preço do método) vive só no SQL (`coupon_discount_cents`); não recalcule no front nem nas rotas. |
| Categorias, indicados, prazo da votação | **Nenhum arquivo**: é dado, edite em `/admin/votacao`. Seed inicial no SQL (seção 12b). |
| Variável de ambiente nova | `.env.example` (documentada) + `DEPLOY.md` (tabela) + Vercel |

## Modelo de dados em 6 linhas

- `ticket_products`: o que está à venda. `quantity` = pessoas por compra, `access` = gala | day | both, `capacity` + `sales_end_at` = lote, `card_price_cents` null = só Pix.
- `orders`: uma compra. `status` pending → paid | expired | cancelled | duplicate | refunded. `kind` paid | courtesy | volunteer. `payment_method` pix | card. `gateway_checked_at` limita o polling.
- `tickets`: um por pessoa. `ticket_code` com prefixo RG- / RD- / RG-C- / RG-V-. Dois check-ins: `checkin_gala_at`, `checkin_day_at`.
- `notification_logs`: auditoria de e-mails.
- `page_views`: acessos, uma linha por sessão × página × dia (`hits`, `source`, `referrer_host`; `country/region/city` só com consentimento). Funções: `track_page_view` (upsert), `analytics_traffic` (agregados + limpeza de 180 dias).
- Funções SQL atômicas: `create_order` (reserva 30 min), `confirm_payment` (idempotente), `revoke_payment` (estorno), `expire_stale_orders`, `issue_courtesy_ticket`, `check_in_ticket`. Painel: `admin_stats`, `admin_search_orders`, `analytics_summary`.
- Premiação: `award_categories` (`kind` online | live, `is_active` + `voting_closes_at`), `award_nominees`, `award_votes` (UNIQUE voter_phone + category_id). Funções: `cast_vote` (cédula inteira, idempotente), `award_vote_counts`, `award_results` (só admin), `close_award_voting`, `award_anonymize` (pós-evento).
- Cupons: `coupons` (código, `percent_off`, escopo `applies_to_access`, `expires_at`, `max_uses`); `requires_day_buyer` (só quem tem pedido Day pago com o mesmo e-mail); `orders.coupon_id/coupon_code/discount_cents` e `amount_cents` já com desconto. Regra única em `coupon_check`: `create_order` aplica, `coupon_preview` só mostra.
- Fluxo: `create_order` → cobrança no gateway → webhook **ou** polling → `confirmPayment` (service) → `confirm_payment` (SQL) → e-mail com QR + PDF.

## Regras e armadilhas (leia antes de editar)

1. **Next 16 difere do que você conhece.** Antes de mexer em roteamento, cache, `use cache`, `next/font` ou `images`, leia o doc correspondente em `node_modules/next/dist/docs/`. Não chute API.
2. **Dois schemas SQL são espelhos.** Edite `schema.rckt_gala.sql` e gere `schema.sql` dele (troque `rckt_gala` por `public`, remova o cabeçalho do schema e a seção 13, `search_path = public, public` vira `public`). Toda mudança vira uma migration idempotente em `supabase/migrations/` para o banco de produção, que o usuário roda à mão no SQL Editor.
3. **Service Role nunca chega ao browser.** Tudo que toca Supabase vive em route handlers ou Server Components. Componentes `'use client'` só chamam `/api/*`.
4. **Pagamento: o gateway é a fonte da verdade.** Nunca marque pedido como pago a partir de webhook, URL de retorno ou polling sem `verifyPayment` no gateway. Valor pago menor que o pedido = `amount_mismatch`. O polling consulta o gateway no máximo a cada 30 s por pedido (`gateway_checked_at`); o webhook passa `throttleMs: 0`.
4b. **Códigos de ingresso nunca saem por rota pública sem o link do pedido.** A busca "Meus ingressos" só devolve status; os QR vão por e-mail. O `/pedido/<uuid>` é a única página que mostra códigos.
5. **React Compiler no lint**: nada de `setState` síncrono dentro de `useEffect`. Use `.then`, `key` para resetar, inicializador preguiçoso ou `useSyncExternalStore`.
6. **Textos do evento não ficam hardcoded** em componentes, e-mail ou PDF: importe de `lib/event.ts`. Ingresso só do Day não pode parecer da Gala (`ticketBranding`).
7. **Não commite** `.env*` (exceto `.env.example`), `public/img/gala/WhatsApp*`, nem chaves em texto.
8. **`NEXT_PUBLIC_*` só entra no build.** Mudou na Vercel → precisa de redeploy. Prefira `APP_URL` (runtime) para a URL pública.
9. **Fontes do PDF** são lidas do disco e vão para a Vercel por `outputFileTracingIncludes` em `next.config.ts`. Fonte nova = adicionar lá também.
10. Idioma: código em inglês, comentários, UI, e-mails e commits em **português do Brasil**. Commits curtos no imperativo, sem rodapés de atribuição.
11. **Normalização do código de cupom existe em dois lugares**: TS (`lib/coupons.ts`) e SQL (`coupon_check`). Mexeu em um, sincronize o outro.
12. **`create_order` tem 12 argumentos.** Qualquer edição na assinatura exige atualizar o `DROP FUNCTION`, o `REVOKE` e o `GRANT` com a assinatura completa nos dois schemas e na migration. O mesmo vale para `coupon_check(TEXT, TEXT, UUID, TEXT)` e `coupon_preview(TEXT, UUID, TEXT)`, cujas assinaturas já mudaram uma vez (DROP da antiga, REVOKE/GRANT da nova).

## Como economizar contexto neste repo

- Não leia `node_modules`, `.next`, `public/img`, `src/assets/fonts`, `package-lock.json`.
- Os dois `schema*.sql` têm 500+ linhas cada: use `grep -n "CREATE\|FUNCTION"` e leia só a função que importa. Nunca leia os dois inteiros, são iguais.
- `src/app/page.tsx` (375 linhas) é quase só JSX de texto: abra por trecho (`grep -n` pela seção) em vez de inteiro.
- Para saber "o que o site faz", este arquivo basta. Não abra o README para isso.
- Para o estado de produção use o conector da Vercel (projeto `website-rckt-gala`, time `natan-telles-projects`) e o do Supabase, em vez de pedir ao usuário.

## Verificação manual (quando mexer em checkout, pagamento ou ingressos)

1. `npm run dev` com `.env.local` apontando para Supabase e `MERCADO_PAGO_TEST_MODE=true`.
2. Comprar o ingresso mais barato → Pix aprovado sozinho → `/pedido/<id>` mostra QR → e-mail no console (sem `RESEND_API_KEY`) ou na caixa.
3. `/admin/checkin` lê o QR e bloqueia a segunda leitura no mesmo evento.
4. Webhook local: ngrok (`allowedDevOrigins` já libera) e URL `/api/webhooks/mercadopago?token=...`.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
