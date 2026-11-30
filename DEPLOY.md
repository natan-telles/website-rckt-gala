# Deploy — Rocket Gala 26'

O site está no ar em **https://www.rcktservice.stream**, hospedado na Vercel (projeto `website-rckt-gala`),
ligado ao GitHub `natan-telles/website-rckt-gala`. Todo push no `main` vira deploy em ~2 min.

## Rotina de atualização

1. Commit + push no `main` (GitHub Desktop ou `git push`).
2. Acompanhe em vercel.com → *Deployments*. Se o build falhar, o site anterior continua no ar.
3. Mudou o banco? Rode a migration nova em `supabase/migrations/` no SQL Editor **antes** do push.

## Variáveis de ambiente (Vercel → Settings → Environment Variables)

| Variável | Valor | Obs. |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | URL do projeto Supabase | |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | anon key | |
| `SUPABASE_SERVICE_ROLE_KEY` | service role | secreta, só no servidor |
| `SUPABASE_SCHEMA` | `rckt_gala` | vazio = `public` |
| `NEXT_PUBLIC_APP_URL` | `https://www.rcktservice.stream` | fixada no build: mudou → *Redeploy* |
| `APP_URL` | `https://www.rcktservice.stream` | lida em runtime (links de e-mail, webhook) |
| `PAYMENT_PROVIDER` | `mercadopago` | |
| `PAYMENT_WEBHOOK_TOKEN` | valor aleatório | o mesmo que vai no `?token=` do webhook |
| `MERCADO_PAGO_ACCESS_TOKEN` | token de **produção** | |
| `MERCADO_PAGO_WEBHOOK_SECRET` | assinatura do webhook | painel do Mercado Pago |
| `MERCADO_PAGO_TEST_MODE` | `false` | |
| `RESEND_API_KEY` | chave do Resend | domínio do `EMAIL_FROM` verificado |
| `EMAIL_FROM` | `Rocket Gala <ingressos@...>` | |
| `ADMIN_PASSWORD` | senha forte | **obrigatória**: sem ela o painel não abre em produção |
| `ADMIN_CHECKIN_PASSWORD` | senha da portaria | opcional, só valida ingressos |

## Webhook do Mercado Pago

- mercadopago.com.br/developers → *Suas integrações* → aplicação → *Webhooks* → modo **Produção**.
- URL: `https://www.rcktservice.stream/api/webhooks/mercadopago?token=<PAYMENT_WEBHOOK_TOKEN>`
- Eventos: **Order** (Pix) e **Pagamentos** (cartão). A assinatura secreta vai em `MERCADO_PAGO_WEBHOOK_SECRET`.
- Estornos e chargebacks chegam pelo mesmo webhook e cancelam o pedido e os ingressos automaticamente.
- Sem webhook o site ainda confirma por consulta (polling), mas só a cada 30 s por pedido.

## Cartão (Checkout Pro)

- Parcelas: `CARD_MAX_INSTALLMENTS` em `src/lib/event.ts` (hoje 2x, juros por conta do comprador).
- Preço no cartão: campo "Preço no cartão" em `/admin/products` (vazio = o ingresso só aceita Pix).
- Em *Seu Negócio → Custos → Pagamento on-line*, escolha receber o cartão **na hora**.

## Checklist antes de divulgar um lote novo

- [ ] `/admin/products` com nomes, preços Pix/cartão e limites certos
- [ ] Compra real do ingresso mais barato → Pix pago → e-mail com QR + PDF chegou
- [ ] `/admin/checkin` lê o QR do ingresso de teste e bloqueia a segunda leitura
- [ ] Pontos "a confirmar" em `src/lib/event.ts` e no FAQ (`src/app/page.tsx`) preenchidos
- [ ] Link do site no Instagram `@rocketsjc` e no grupo do WhatsApp

## Primeiro deploy (referência)

Importar o repositório na Vercel (framework Next.js, build padrão), colar as variáveis acima, *Deploy*.
Domínio: *Settings → Domains → Add* → registro CNAME apontando para `cname.vercel-dns.com`.
