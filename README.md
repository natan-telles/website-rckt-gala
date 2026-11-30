# Rocket Gala 26' — site de ingressos

Site de venda de ingressos da **Rocket Gala (18/12)** e do **Rocket Day (05/12)**, do ministério Rocket da Lagoinha SJC.
Next.js 16 + Supabase + Mercado Pago (Pix e cartão) + Resend. Produção: https://www.rcktservice.stream

## O que o site faz

| Área | O que tem |
|---|---|
| **Landing** (`/`) | Cortina de veludo, countdown, tipos de ingresso com selo dourado, dress code, tabela Gala × Day, FAQ |
| **Checkout** | Nome/WhatsApp/e-mail (+ nome dos convidados na promoção) → Pix na tela ou cartão no Mercado Pago → confirmação automática |
| **Ingressos** | Um QR Code **por pessoa**. Chegam no e-mail (inline + PDF anexo) e ficam em `/pedido/<id>` |
| **Meus ingressos** | Busca por e-mail ou WhatsApp. Pedido pendente reabre o Pix; pedido pago reenvia os QR para o e-mail do cadastro |
| **Admin** (`/admin`) | Pedidos (busca e filtro no banco, 100 por página), aprovação manual, reenvio de e-mail, PDF, cortesias/voluntários, CSV |
| **Preços** (`/admin/products`) | Nomes, preços Pix e cartão, selos, limite de ingressos e data limite (lotes) |
| **Portaria** (`/admin/checkin`) | Leitor de QR com câmera, escolha da portaria (Day ou Gala), contador ao vivo. Senha própria opcional |
| **Métricas / Logs** | Receita por tipo, pedidos por dia, origem (`?src=`), idades; auditoria de e-mails e estornos |

## Como rodar

```bash
npm install
cp .env.example .env.local   # preencha as chaves
npm run dev                  # http://localhost:3000
```

Sem Supabase configurado o site abre em **modo demonstração**: catálogo fixo e Pix simulado (não grava nada).
No Windows, `rodar.bat` faz tudo isso com dois cliques.

Antes de entregar qualquer mudança: `npm run lint` e `npx tsc --noEmit`.

## Banco de dados

- **Projeto novo**: rode `supabase/schema.sql` inteiro no SQL Editor. Deixe `SUPABASE_SCHEMA` vazio.
- **Mesmo projeto do Baile** (produção): rode `supabase/schema.rckt_gala.sql`, adicione `rckt_gala` em *Project Settings → Data API → Exposed schemas* e use `SUPABASE_SCHEMA=rckt_gala`.
- **Banco já existente**: rode só as migrations novas em `supabase/migrations/` (idempotentes, em ordem de data).

Os dois arquivos de schema são espelhos: toda mudança vai nos dois e vira uma migration.

## Modelo de dados (resumo)

- `ticket_products` — o que está à venda (`quantity` = pessoas por compra; `access` = gala | day | both; `card_price_cents` null = só Pix; `capacity` + `sales_end_at` = lote).
- `orders` — cada compra. `status`: pending → paid | expired | cancelled | duplicate | refunded. Cortesia/voluntário são pedidos `kind` ≠ paid com valor 0.
- `tickets` — um por pessoa, com `ticket_code` (RG-… / RD-… / RG-C-… / RG-V-…), `access` e dois check-ins (`checkin_gala_at`, `checkin_day_at`).

Fluxo: `create_order` reserva por 30 min → cobrança no Mercado Pago → webhook **ou** polling chamam `confirm_payment` (idempotente) → ingressos emitidos → e-mail com QR + PDF. Estorno ou chargeback no gateway chama `revoke_payment` e cancela os ingressos.

## Estrutura

```
src/app/page.tsx                  landing
src/app/pedido/[orderId]          página do pedido (Pix pendente ou ingressos)
src/app/pagamento/retorno         volta do cartão (Checkout Pro)
src/app/admin/*                   painel (pedidos, products, checkin, analytics, logs)
src/app/api/checkout              cria pedido + cobrança / resumo do pedido
src/app/api/checkout/confirm      confirma pagamento (polling, limitado a 1 consulta ao gateway por 30 s)
src/app/api/webhooks/mercadopago  webhook assinado do Mercado Pago
src/app/api/orders/lookup         "Meus ingressos" (sem expor códigos)
src/app/api/admin/*               rotas do painel (senha no header x-admin-password)
src/lib/event.ts                  datas, endereços, textos do evento
src/lib/products.ts               catálogo (fallback sem Supabase)
src/lib/payments/*                Mercado Pago, confirmação, estorno
src/lib/notifications/email.ts    templates de e-mail (Resend)
src/lib/tickets/pdf.tsx           PDF dos ingressos (uma página por pessoa)
src/lib/rate-limit.ts             limite de tentativas (login, busca, polling)
supabase/schema*.sql              banco + funções (create_order, confirm_payment, revoke_payment, check_in_ticket...)
supabase/migrations/              alterações incrementais para bancos existentes
```

Para quem trabalha com IA no projeto: `AGENTS.md`.

## Licença

MIT.
