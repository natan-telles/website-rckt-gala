'use client';

import React, { useEffect, useState } from 'react';
import { AdminShell } from '@/components/AdminShell';
import { adminFetch } from '@/lib/admin-session';
import { formatPrice } from '@/lib/payments/format';
import { BR_STATES } from '@/lib/geo';
import type { AnalyticsData } from '@/app/api/admin/analytics/route';
import type { AnalyticsTraffic } from '@/types/database';

export default function AnalyticsPage() {
  return (
    <AdminShell tab="analytics" title="Métricas" subtitle="Vendas, conversão e público">
      {({ password }) => <AnalyticsPanel password={password} />}
    </AdminShell>
  );
}

function Bar({ value, max, color = '#C9A45C' }: { value: number; max: number; color?: string }) {
  const pct = max > 0 ? Math.max(2, Math.round((value / max) * 100)) : 0;
  return (
    <div className="h-1.5 bg-[#0E0B0C] w-full">
      <div className="h-full" style={{ width: `${pct}%`, background: color }} />
    </div>
  );
}

function AnalyticsPanel({ password }: { password: string }) {
  const [data, setData] = useState<AnalyticsData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    adminFetch<{ data?: AnalyticsData }>(password, '/api/admin/analytics').then((json) => {
      if (json.success && json.data) setData(json.data);
      else setError(json.error ?? 'Erro ao carregar métricas.');
    });
  }, [password]);

  if (error) return <div className="p-4 border border-red-500/50 bg-red-950/30 text-xs text-red-200">{error}</div>;
  if (!data) return <p className="text-xs text-[#7A6F66]">Carregando...</p>;

  const t = data.totals;
  const maxDay = Math.max(...data.byDay.map((d) => d.orders), 1);
  const maxProduct = Math.max(...data.byProduct.map((p) => p.revenueCents), 1);
  const maxSource = Math.max(...data.bySource.map((s) => s.orders), 1);
  const maxAge = Math.max(...data.ages.map((a) => a.count), 1);
  const traffic = data.traffic;

  return (
    <div className="space-y-6">
      <section className="grid grid-cols-2 md:grid-cols-4 gap-2">
        {[
          ['Receita', formatPrice(t.revenueCents), 'text-[#C9A45C]'],
          ['Pedidos pagos', String(t.ordersPaid), 'text-emerald-400'],
          ['Conversão', `${t.conversion}%`, 'text-[#F3ECE2]'],
          ['Pix pendentes · perdidos', `${t.ordersPending} · ${t.ordersExpired}`, 'text-amber-300'],
          ['Ingressos pagos', String(t.ticketsPaid), 'text-[#F3ECE2]'],
          ['Cortesias · Equipe', `${t.ticketsCourtesy} · ${t.ticketsVolunteer}`, 'text-[#F3ECE2]'],
          ['Na Gala (18/12)', `${t.checkinGala} / ${t.ticketGala}`, 'text-[#F3ECE2]'],
          ['No Day (05/12)', `${t.checkinDay} / ${t.ticketDay}`, 'text-[#F3ECE2]'],
          ['Visitas ao site', traffic ? String(traffic.totals.visits) : '—', 'text-[#F3ECE2]'],
          ['Páginas vistas', traffic ? String(traffic.totals.views) : '—', 'text-[#F3ECE2]'],
        ].map(([label, value, color]) => (
          <div key={label} className="bg-[#160F10] border border-[#2A1A1C] p-4">
            <span className="font-label text-[7px] text-[#7A6F66] block">{label}</span>
            <span className={`font-display text-2xl block mt-1 ${color}`}>{value}</span>
          </div>
        ))}
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className="gala-frame--thin bg-[#160F10] p-5">
          <h2 className="font-label text-[8px] text-[#C9A45C] mb-4">Receita por tipo de ingresso</h2>
          <div className="space-y-3">
            {data.byProduct.map((p) => (
              <div key={p.name} className="text-xs">
                <div className="flex justify-between mb-1"><span>{p.name}</span><span className="text-[#C9A45C]">{formatPrice(p.revenueCents)} · {p.orders} pedidos · {p.tickets} pessoas</span></div>
                <Bar value={p.revenueCents} max={maxProduct} />
              </div>
            ))}
            {!data.byProduct.length && <p className="text-xs text-[#7A6F66]">Sem vendas ainda.</p>}
          </div>
        </section>

        <section className="gala-frame--thin bg-[#160F10] p-5">
          <h2 className="font-label text-[8px] text-[#C9A45C] mb-4">Pedidos por dia (criados · pagos)</h2>
          <div className="space-y-3">
            {data.byDay.map((d) => (
              <div key={d.day} className="text-xs">
                <div className="flex justify-between mb-1"><span>{d.day}</span><span className="text-[#B8ADA0]">{d.orders} · <span className="text-emerald-400">{d.paid}</span> · {formatPrice(d.revenueCents)}</span></div>
                <Bar value={d.orders} max={maxDay} color="#6B0F1A" />
                <Bar value={d.paid} max={maxDay} color="#34D399" />
              </div>
            ))}
            {!data.byDay.length && <p className="text-xs text-[#7A6F66]">Sem pedidos ainda.</p>}
          </div>
        </section>

        <section className="gala-frame--thin bg-[#160F10] p-5">
          <h2 className="font-label text-[8px] text-[#C9A45C] mb-4">Origem (?src= / utm_source)</h2>
          <div className="space-y-3">
            {data.bySource.map((s) => (
              <div key={s.source} className="text-xs">
                <div className="flex justify-between mb-1"><span>{s.source}</span><span className="text-[#B8ADA0]">{s.orders} pedidos · <span className="text-emerald-400">{s.paid} pagos</span></span></div>
                <Bar value={s.orders} max={maxSource} />
              </div>
            ))}
          </div>
        </section>

        <section className="gala-frame--thin bg-[#160F10] p-5">
          <h2 className="font-label text-[8px] text-[#C9A45C] mb-4">Idade dos compradores (quem informou)</h2>
          <div className="space-y-3">
            {data.ages.map((a) => (
              <div key={a.range} className="text-xs">
                <div className="flex justify-between mb-1"><span>{a.range}</span><span className="text-[#B8ADA0]">{a.count}</span></div>
                <Bar value={a.count} max={maxAge} />
              </div>
            ))}
          </div>
        </section>
      </div>

      {traffic ? (
        <TrafficPanel traffic={traffic} orderSources={data.bySource} />
      ) : (
        <div className="p-4 border border-amber-500/40 bg-amber-950/20 text-xs text-amber-200">
          Acessos ao site indisponíveis. {data.trafficError}
        </div>
      )}

      <p className="font-label text-[7px] text-[#7A6F66]">Gerado em {new Date(data.generatedAt).toLocaleString('pt-BR')}</p>
    </div>
  );
}

// Acessos: visitas = sessões distintas (id aleatório no browser, sem IP); UF/cidade só de quem aceitou cookies.
function TrafficPanel({ traffic, orderSources }: { traffic: AnalyticsTraffic; orderSources: AnalyticsData['bySource'] }) {
  const maxDay = Math.max(...traffic.byDay.map((d) => d.views), 1);
  const maxPath = Math.max(...traffic.byPath.map((p) => p.visits), 1);
  const maxSource = Math.max(...traffic.bySource.map((s) => s.visits), 1);
  const maxReferrer = Math.max(...traffic.byReferrer.map((r) => r.visits), 1);
  const maxRegion = Math.max(...traffic.byRegion.map((r) => r.visits), 1);
  const maxCity = Math.max(...traffic.byCity.map((c) => c.visits), 1);
  const ordersBySource = new Map(orderSources.map((s) => [s.source, s]));
  const consentedNote = `de ${traffic.totals.consented} visitantes que aceitaram cookies`;

  return (
    <div className="space-y-4">
      <h2 className="font-label text-[8px] text-[#B8ADA0]">Acessos ao site (contagem própria, sem IP)</h2>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className="gala-frame--thin bg-[#160F10] p-5">
          <h2 className="font-label text-[8px] text-[#C9A45C] mb-4">Acessos por dia (páginas vistas · visitas)</h2>
          <div className="space-y-3">
            {traffic.byDay.map((d) => (
              <div key={d.day} className="text-xs">
                <div className="flex justify-between mb-1"><span>{d.day}</span><span className="text-[#B8ADA0]">{d.views} · <span className="text-emerald-400">{d.visits}</span></span></div>
                <Bar value={d.views} max={maxDay} color="#6B0F1A" />
                <Bar value={d.visits} max={maxDay} color="#34D399" />
              </div>
            ))}
            {!traffic.byDay.length && <p className="text-xs text-[#7A6F66]">Sem acessos ainda.</p>}
          </div>
        </section>

        <section className="gala-frame--thin bg-[#160F10] p-5">
          <h2 className="font-label text-[8px] text-[#C9A45C] mb-4">Páginas mais vistas (visitas · páginas vistas)</h2>
          <div className="space-y-3">
            {traffic.byPath.map((p) => (
              <div key={p.path} className="text-xs">
                <div className="flex justify-between mb-1"><span className="font-mono">{p.path}</span><span className="text-[#B8ADA0]">{p.visits} · {p.views}</span></div>
                <Bar value={p.visits} max={maxPath} />
              </div>
            ))}
            {!traffic.byPath.length && <p className="text-xs text-[#7A6F66]">Sem acessos ainda.</p>}
          </div>
        </section>

        <section className="gala-frame--thin bg-[#160F10] p-5">
          <h2 className="font-label text-[8px] text-[#C9A45C] mb-4">Origem das visitas (?src= / utm_source)</h2>
          <div className="space-y-3">
            {traffic.bySource.map((s) => {
              const orders = ordersBySource.get(s.source);
              return (
                <div key={s.source} className="text-xs">
                  <div className="flex justify-between mb-1">
                    <span>{s.source}</span>
                    <span className="text-[#B8ADA0]">{s.visits} visitas · {orders?.orders ?? 0} pedidos · <span className="text-emerald-400">{orders?.paid ?? 0} pagos</span></span>
                  </div>
                  <Bar value={s.visits} max={maxSource} />
                </div>
              );
            })}
            {!traffic.bySource.length && <p className="text-xs text-[#7A6F66]">Sem acessos ainda.</p>}
          </div>
        </section>

        <section className="gala-frame--thin bg-[#160F10] p-5">
          <h2 className="font-label text-[8px] text-[#C9A45C] mb-4">Sites de origem (referrer)</h2>
          <div className="space-y-3">
            {traffic.byReferrer.map((r) => (
              <div key={r.host} className="text-xs">
                <div className="flex justify-between mb-1"><span className="font-mono">{r.host}</span><span className="text-[#B8ADA0]">{r.visits}</span></div>
                <Bar value={r.visits} max={maxReferrer} />
              </div>
            ))}
            {!traffic.byReferrer.length && <p className="text-xs text-[#7A6F66]">Ninguém chegou por link de outro site ainda.</p>}
          </div>
        </section>

        <section className="gala-frame--thin bg-[#160F10] p-5">
          <h2 className="font-label text-[8px] text-[#C9A45C] mb-1">Por estado</h2>
          <p className="font-label text-[7px] text-[#7A6F66] mb-4">{consentedNote}</p>
          <div className="space-y-3">
            {traffic.byRegion.map((r) => (
              <div key={r.region} className="text-xs">
                <div className="flex justify-between mb-1"><span>{BR_STATES[r.region] ?? r.region}</span><span className="text-[#B8ADA0]">{r.visits}</span></div>
                <Bar value={r.visits} max={maxRegion} />
              </div>
            ))}
            {!traffic.byRegion.length && <p className="text-xs text-[#7A6F66]">Ninguém aceitou cookies ainda.</p>}
          </div>
        </section>

        <section className="gala-frame--thin bg-[#160F10] p-5">
          <h2 className="font-label text-[8px] text-[#C9A45C] mb-1">Por cidade</h2>
          <p className="font-label text-[7px] text-[#7A6F66] mb-4">{consentedNote}</p>
          <div className="space-y-3">
            {traffic.byCity.map((c) => (
              <div key={`${c.city}|${c.region ?? ''}`} className="text-xs">
                <div className="flex justify-between mb-1"><span>{c.city}{c.region ? ` · ${c.region}` : ''}</span><span className="text-[#B8ADA0]">{c.visits}</span></div>
                <Bar value={c.visits} max={maxCity} />
              </div>
            ))}
            {!traffic.byCity.length && <p className="text-xs text-[#7A6F66]">Ninguém aceitou cookies ainda.</p>}
          </div>
        </section>
      </div>
    </div>
  );
}
