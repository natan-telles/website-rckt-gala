# Rocket Gala 26' — site de ingressos

Site de venda de ingressos da **Rocket Gala (18/12)** e do **Rocket Day (05/12)**, do ministério Rocket da Lagoinha SJC.
Mesma base do site do Baile da Lagoa (Next.js + Supabase + Pix via Mercado Pago + Resend), adaptada para **loja direta** (sem fila de espera) com **vários tipos de ingresso**.

## O que o site faz

| Área | O que tem |
|---|---|
| **Landing** (`/`) | Cortina de veludo, countdown, textos do briefing, 4 tipos de ingresso com selo dourado, dress code, tabela Gala × Day, FAQ |
| **Checkout** | Modal com nome/WhatsApp/e-mail (+ nome dos 3 convidados na promoção) → Pix na tela (QR + copia e cola) → confirmação automática |
| **Ingressos** | Um QR Code **por pessoa**. Chegam no e-mail (inline + PDF anexo) e ficam em `/pedido/<id>` e em "Meus ingressos" |
| **Admin** (`/admin`) | Pedidos, aprovação manual, reenvio de e-mail, PDF, cortesias/voluntários, exportar CSV, lista de check-in por evento |
| **Preços** (`/admin/products`) | Editar nomes, preços, selos, limite de ingressos e data limite (serve para criar lotes) |
| **Portaria** (`/admin/checkin`) | Leitor de QR com câmera, escolha da portaria (Day ou Gala), contador ao vivo. O combo vale nas duas |
| **Métricas / Logs** | Receita por tipo, pedidos por dia, origem (`?src=`), idades; auditoria de e-mails |

## Como rodar

```bash
npm install
cp .env.example .env.local   # preencha as chaves
npm run dev                  # http://localhost:3000
```

Sem Supabase configurado o site abre em **modo demonstração**: mostra o catálogo fixo do briefing e simula um Pix (não grava nada).

## Passo a passo para colocar no ar

1. **Supabase** — duas opções:
   - **Projeto novo** (mais simples): rode `supabase/schema.sql` inteiro no SQL Editor. Deixe `SUPABASE_SCHEMA` vazio.
   - **Mesmo projeto do Baile**: rode `supabase/schema.rckt_gala.sql` (cria tudo dentro do schema `rckt_gala`, sem mexer nas tabelas do Baile), adicione `rckt_gala` em *Project Settings → Data API → Exposed schemas* e ponha `SUPABASE_SCHEMA=rckt_gala` no `.env.local`.
   Os dois scripts já cadastram os 4 ingressos do briefing.
2. **Mercado Pago**: mesmo access token do Baile serve. Cadastre o webhook (evento *Order*) em `https://<dominio>/api/webhooks/mercadopago?token=<PAYMENT_WEBHOOK_TOKEN>`.
3. **Resend**: `RESEND_API_KEY` + `EMAIL_FROM` com domínio verificado.
4. **Vercel**: importe o repositório, cole as variáveis do `.env.local`, deploy. Depois ajuste `NEXT_PUBLIC_APP_URL`/`APP_URL` para o domínio final.
5. **Fotos**: troque `public/img/gala/clima-01.jpg`, `clima-02.jpg` e `clima-03.jpg` (são placeholders com granulação) por fotos reais em P&B. A cortina (`curtain.jpg`) é procedural e pode ficar.
6. **Pontos "a confirmar"** do briefing: edite `src/lib/event.ts` (endereço, horário do Day, idade mínima, WhatsApp de contato) e o FAQ em `src/app/page.tsx`.

## Animações (GSAP, gratuito)

- **Hero em dois atos** (`HeroCurtain.tsx`): a seção fica fixa e, ao rolar, a cortina se abre e revela o palco com holofote e poeira dourada (`GoldDust.tsx`, canvas 2D leve).
- **O mistério** (`MysterySection.tsx`): frases entram desfocadas e ganham foco no scroll; "dossiê do caso" com carimbos de horário (edite `STAMPS` quando a programação fechar).
- **Capítulos numerados** `/01`…`/06` nos títulos de seção.
- **Convite lacrado** (`EntryGate.tsx`): portão de entrada com texto digitando, só na primeira visita da sessão. `?convite=1` força mostrar.
- Tudo respeita `prefers-reduced-motion`.

## Modelo de dados (resumo)

- `ticket_products` — o que está à venda (`quantity` = pessoas por compra; `access` = gala | day | both; `capacity` + `sales_end_at` = lote).
- `orders` — cada compra: comprador, produto, `attendee_names[]`, pagamento. Cortesia/voluntário são pedidos `kind` ≠ paid com valor 0.
- `tickets` — um por pessoa, com `ticket_code` (RG-… / RD-… / RG-C-… / RG-V-…), `access` e dois check-ins (`checkin_gala_at`, `checkin_day_at`).

Fluxo do pagamento: `create_order` reserva por 30 min → Pix gerado no Mercado Pago → webhook **ou** polling da tela chamam `confirm_payment` (idempotente) → ingressos emitidos → e-mail com QR + PDF.

## Estrutura

```
src/app/page.tsx                  landing
src/app/pedido/[orderId]          página do pedido (Pix pendente ou ingressos)
src/app/admin/*                   painel (pedidos, products, checkin, analytics, logs)
src/app/api/checkout              cria pedido + Pix / resumo do pedido
src/app/api/checkout/confirm      confirma pagamento (polling)
src/app/api/webhooks/*            webhooks dos gateways
src/app/api/admin/*               rotas do painel (senha no header x-admin-password)
src/lib/event.ts                  datas, endereços, textos do evento
src/lib/products.ts               catálogo (fallback sem Supabase)
src/lib/payments/*                Mercado Pago / InfinitePay / confirmação
src/lib/notifications/email.ts    templates de e-mail (Resend)
src/lib/tickets/pdf.tsx           PDF dos ingressos (uma página por pessoa)
src/assets/fonts                  Playfair, Pinyon, Montserrat (self-hosted; usadas no site e no PDF)
supabase/schema.sql               banco + funções (create_order, confirm_payment, check_in_ticket...)
```

## Licença

MIT.
