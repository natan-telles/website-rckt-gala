# Notas para agentes

- Projeto Next.js 16 (App Router, `cacheComponents`), Tailwind 4, Supabase (Service Role só no servidor), Mercado Pago Pix, Resend.
- Esta versão do Next pode ter mudanças em relação ao que você conhece: leia `node_modules/next/dist/docs/` antes de mexer em roteamento, cache ou `next/font`.
- Regras de negócio ficam no banco (`supabase/schema.sql`): reserva de vaga, emissão de ingressos e check-in são funções SQL atômicas. Mude lá primeiro, depois nos tipos em `src/types/database.ts`.
- Textos e datas do evento: `src/lib/event.ts`. Catálogo de fallback (sem Supabase): `src/lib/products.ts`.
- Lint usa as regras do React Compiler (`react-hooks/set-state-in-effect`): não chame `setState` de forma síncrona dentro de `useEffect`; use `.then`, `key` para resetar estado ou inicializador preguiçoso.
- `npm run lint` e `npx tsc --noEmit` precisam passar antes de entregar.
