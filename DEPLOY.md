# Deploy na Vercel — Rocket Gala 26'

Passo a passo do primeiro deploy e do que precisa ser conectado depois.
Tudo aqui parte do princípio de que o site já roda localmente com `rodar.bat`.

## 1. Subir o código para o GitHub

**Com GitHub Desktop** (mais simples):
1. *File → Add local repository* → escolher a pasta `website-rckt-day-gala`.
   Se ele disser que a pasta não é um repositório, clique em *create a repository* ali mesmo.
2. *Publish repository* → nome `website-rckt-day-gala`, marcar **Keep this code private** → *Publish*.
3. Toda alteração futura: escrever um resumo no campo de commit → *Commit to main* → *Push origin*.

**Pela linha de comando** (na pasta do projeto):
```bash
git init
git add .
git commit -m "Rocket Gala 26' - primeiro deploy"
git branch -M main
git remote add origin https://github.com/SEU-USUARIO/website-rckt-day-gala.git
git push -u origin main
```

> O `.gitignore` já deixa `.env.local` e `node_modules` de fora. Nunca suba o `.env.local`.

## 2. Criar o projeto na Vercel

1. vercel.com → *Add New… → Project* → *Import* o repositório `website-rckt-day-gala`.
2. Framework: **Next.js** (detectado sozinho). Build command e output: deixar o padrão.
3. Antes de clicar em *Deploy*, abrir **Environment Variables** e colar as variáveis abaixo.
4. *Deploy*. O primeiro build leva 2–3 min. A URL provisória é algo como `website-rckt-day-gala.vercel.app`.

### Variáveis de ambiente (Production)

Copie do seu `.env.local`, trocando só o que está marcado.

| Variável | Valor | Obs. |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | igual ao local | |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | igual ao local | |
| `SUPABASE_SERVICE_ROLE_KEY` | igual ao local | secreta |
| `SUPABASE_SCHEMA` | `rckt_gala` | |
| `NEXT_PUBLIC_APP_URL` | `https://gala.rcktservice.stream` | o domínio final (passo 3). Enquanto não tiver domínio, use a URL `.vercel.app` |
| `APP_URL` | mesmo valor acima | lido em runtime, não exige rebuild |
| `PAYMENT_PROVIDER` | `mercadopago` | |
| `PAYMENT_WEBHOOK_TOKEN` | igual ao local | o mesmo que vai no `?token=` do webhook |
| `MERCADO_PAGO_ACCESS_TOKEN` | **token de produção** | não o de teste |
| `MERCADO_PAGO_WEBHOOK_SECRET` | assinatura do webhook de produção | passo 4 |
| `MERCADO_PAGO_TEST_MODE` | `false` | |
| `RESEND_API_KEY` | igual ao local | |
| `EMAIL_FROM` | `Rocket Gala <ingressos@SEU-DOMINIO>` | domínio verificado no Resend |
| `ADMIN_PASSWORD` | senha forte | diferente da do Baile |
| `ADMIN_CHECKIN_PASSWORD` | senha da portaria | opcional |

Dica: na Vercel dá pra colar o `.env.local` inteiro de uma vez — o campo de variáveis aceita
várias linhas `CHAVE=valor` e separa sozinho.

## 3. Domínio

1. Projeto na Vercel → *Settings → Domains* → *Add* → `gala.rcktservice.stream`.
2. A Vercel mostra um registro **CNAME** (`gala` → `cname.vercel-dns.com`). Crie esse registro
   onde o DNS de `rcktservice.stream` é gerenciado (o mesmo lugar onde o Baile foi configurado).
3. Em alguns minutos o cadeado (HTTPS) aparece sozinho.
4. Atualize `NEXT_PUBLIC_APP_URL` e `APP_URL` para `https://gala.rcktservice.stream` e faça um
   *Redeploy* (Deployments → ⋯ → Redeploy) para o `NEXT_PUBLIC_` entrar no build.

## 4. Webhook do Mercado Pago (produção)

1. mercadopago.com.br/developers → *Suas integrações* → aplicação **Rocket Gala** → *Webhooks*.
2. Modo **Produção** → URL:
   `https://gala.rcktservice.stream/api/webhooks/mercadopago?token=SEU_PAYMENT_WEBHOOK_TOKEN`
3. Eventos: **Order** (API Orders — Pix) **e Pagamentos** (Checkout Pro — cartão). Salvar.
4. Copiar a **Assinatura secreta** → `MERCADO_PAGO_WEBHOOK_SECRET` na Vercel → Redeploy.
5. Testar: comprar um ingresso de verdade (o mais barato, R$ 29,90) e conferir que o e-mail chega.
   Depois cancele/estorne no painel do Mercado Pago se quiser.

Mesmo sem o webhook o site confirma o pagamento por consulta (polling); o webhook só deixa
a confirmação instantânea e cobre quem fecha a aba antes de pagar.

### Cartão (Checkout Pro)

- O site manda o comprador para a página do Mercado Pago e ele volta para `/pagamento/retorno`.
- Parcelas: `CARD_MAX_INSTALLMENTS` em `src/lib/event.ts` (hoje 2x, juros por conta do comprador).
- Preço no cartão: campo "Preço no cartão" em `/admin/products` (vazio = o ingresso só aceita Pix).
- Em *Seu Negócio → Custos → Pagamento on-line*, escolha receber o cartão **na hora** (taxa 4,98%).
- Banco já existente: rode `supabase/migrations/2026-11-28-cartao.rckt_gala.sql` uma vez.

## 5. Resend (e-mail)

- *Domains*: o domínio do `EMAIL_FROM` precisa estar **Verified**. Se for o mesmo do Baile, já está.
- Teste pelo painel admin: `/admin` → aba de notificações → *Enviar e-mail de teste*.

## 6. Checklist antes de divulgar

- [ ] `/admin/products` lista os 4 ingressos e os preços certos
- [ ] Compra real de teste do Rocket Day (R$ 29,90) → Pix pago → e-mail com QR + PDF chegou
- [ ] `/admin/checkin` lê o QR do ingresso de teste (usar a câmera do celular)
- [ ] Trocar as 3 fotos placeholder em `public/img/gala/` (clima-01/02/03.jpg)
- [ ] Preencher o que ainda está "a confirmar": local do Rocket Day, política de troca, idade mínima
- [ ] `ADMIN_PASSWORD` diferente da do Baile
- [ ] Link do site no Instagram `@rocketsjc` e no grupo do WhatsApp

## Depois do deploy

Qualquer mudança: commit + push → a Vercel faz o deploy sozinha em ~2 min.
Variáveis de ambiente mudam em *Settings → Environment Variables* (as `NEXT_PUBLIC_*` exigem Redeploy).
