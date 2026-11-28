'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, ChevronDown, Download, FileDown, Gift, Mail, RefreshCw, Search, Trash2, UserCheck, XCircle } from 'lucide-react';
import { AdminShell } from '@/components/AdminShell';
import { adminFetch } from '@/lib/admin-session';
import { formatPrice } from '@/lib/payments/format';
import { ACCESS_LABELS } from '@/lib/event';
import { TICKET_KINDS } from '@/lib/tickets/kinds';
import type { AdminOrder } from '@/app/api/admin/orders/route';
import type { OrderStatus, TicketAccess, Ticket } from '@/types/database';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

type StatusFilter = 'all' | OrderStatus;

const STATUS_LABELS: Record<OrderStatus, { label: string; color: string }> = {
  paid: { label: 'Pago', color: 'text-emerald-400 border-emerald-500/40 bg-emerald-950/30' },
  pending: { label: 'Aguardando Pix', color: 'text-amber-300 border-amber-500/40 bg-amber-950/30' },
  expired: { label: 'Expirado', color: 'text-[#B8ADA0] border-[#2A1A1C] bg-[#0E0B0C]' },
  cancelled: { label: 'Cancelado', color: 'text-red-300 border-red-500/40 bg-red-950/30' },
  duplicate: { label: 'Duplicado', color: 'text-fuchsia-300 border-fuchsia-500/40 bg-fuchsia-950/30' },
};

function formatDate(iso: string | null) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function formatPhone(phone: string | null) {
  if (!phone) return '—';
  const d = phone.replace(/\D/g, '');
  return d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : d.length === 10 ? `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}` : phone;
}

function csvEscape(value: unknown) {
  const s = String(value ?? '');
  return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function downloadCsv(filename: string, rows: Array<Array<string | number>>) {
  const csv = '﻿' + rows.map((r) => r.map(csvEscape).join(';')).join('\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export default function AdminPage() {
  return (
    <AdminShell tab="orders" title="Pedidos" subtitle="Vendas, ingressos emitidos e cortesias">
      {({ password }) => <OrdersPanel password={password} />}
    </AdminShell>
  );
}

function OrdersPanel({ password }: { password: string }) {
  const [orders, setOrders] = useState<AdminOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [expanded, setExpanded] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [showCourtesy, setShowCourtesy] = useState(false);
  const [showTools, setShowTools] = useState(false);

  const load = useCallback(
    () =>
      adminFetch<{ data?: AdminOrder[] }>(password, '/api/admin/orders').then((json) => {
        if (json.success && json.data) {
          setOrders(json.data);
          setError(null);
        } else setError(json.error ?? 'Erro ao carregar pedidos.');
        setLoading(false);
      }),
    [password]
  );

  const refresh = () => {
    setLoading(true);
    void load();
  };

  useEffect(() => {
    void load();
  }, [load]);

  const notify = (ok: boolean, text: string) => {
    setFeedback({ ok, text });
    setTimeout(() => setFeedback(null), 6000);
  };

  const runAction = async (orderId: string, action: string, extra: Record<string, unknown> = {}, confirmText?: string) => {
    if (confirmText && !confirm(confirmText)) return;
    setBusy(orderId);
    const json = await adminFetch(password, '/api/admin/orders', { method: 'POST', body: JSON.stringify({ action, orderId, ...extra }) });
    setBusy(null);
    notify(json.success, json.success ? 'Feito.' : json.error ?? 'Erro.');
    if (json.success) void load();
  };

  const runTicketAction = async (ticket: Ticket, action: 'cancel_ticket' | 'restore_ticket' | 'rename_ticket') => {
    let name: string | null = null;
    if (action === 'rename_ticket') {
      name = prompt('Novo nome do convidado (vai para a lista do check-in):', ticket.attendee_name);
      if (!name) return;
    } else if (!confirm(action === 'cancel_ticket' ? `Cancelar o ingresso ${ticket.ticket_code} de ${ticket.attendee_name}? Ele deixa de valer na portaria.` : `Reativar o ingresso ${ticket.ticket_code}?`)) return;
    const json = await adminFetch(password, '/api/admin/orders', { method: 'POST', body: JSON.stringify({ action, ticketId: ticket.id, name }) });
    notify(json.success, json.success ? 'Feito.' : json.error ?? 'Erro.');
    if (json.success) void load();
  };

  const resendEmail = async (order: AdminOrder) => {
    const target = prompt('Reenviar os ingressos para qual e-mail?', order.buyer_email ?? '');
    if (!target) return;
    setBusy(order.id);
    const json = await adminFetch<{ message?: string }>(password, '/api/admin/notifications/resend-email', { method: 'POST', body: JSON.stringify({ orderId: order.id, targetEmail: target }) });
    setBusy(null);
    notify(json.success, json.success ? json.message ?? 'Reenviado.' : json.error ?? 'Falha ao reenviar.');
  };

  const downloadPdf = async (order: AdminOrder) => {
    try {
      const res = await fetch(`/api/admin/tickets/pdf?order=${order.id}`, { headers: { 'x-admin-password': password } });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        throw new Error(json.error || 'Falha ao gerar o PDF.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `ingressos-rocket-gala-${order.buyer_name.split(' ')[0].toLowerCase()}-${order.id.slice(0, 6)}.pdf`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      notify(false, err instanceof Error ? err.message : 'Falha ao baixar o PDF.');
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const digits = q.replace(/\D/g, '');
    return orders.filter((o) => {
      if (status !== 'all' && o.status !== status) return false;
      if (!q) return true;
      return (
        o.buyer_name.toLowerCase().includes(q) ||
        (o.buyer_email ?? '').includes(q) ||
        (digits.length >= 4 && (o.buyer_phone ?? '').includes(digits)) ||
        o.attendee_names.some((n) => n.toLowerCase().includes(q)) ||
        o.tickets.some((t) => t.ticket_code.toLowerCase().includes(q) || t.attendee_name.toLowerCase().includes(q)) ||
        o.id.startsWith(q)
      );
    });
  }, [orders, search, status]);

  const stats = useMemo(() => {
    const paid = orders.filter((o) => o.status === 'paid');
    const tickets = paid.flatMap((o) => o.tickets.filter((t) => t.status === 'issued'));
    return {
      paidOrders: paid.filter((o) => o.kind === 'paid').length,
      pending: orders.filter((o) => o.status === 'pending').length,
      revenue: paid.filter((o) => o.kind === 'paid').reduce((s, o) => s + (o.paid_amount_cents ?? o.amount_cents), 0),
      tickets: tickets.length,
      gala: tickets.filter((t) => t.access !== 'day').length,
      day: tickets.filter((t) => t.access !== 'gala').length,
      courtesy: tickets.filter((t) => t.kind !== 'paid').length,
    };
  }, [orders]);

  const exportOrders = () => {
    const rows = [
      ['Data', 'Status', 'Tipo', 'Comprador', 'WhatsApp', 'E-mail', 'Idade', 'Instagram', 'Ingresso', 'Acesso', 'Qtd', 'Valor', 'Pago em', 'Códigos', 'Convidados', 'Origem', 'Obs'],
      ...orders.map((o) => [
        formatDate(o.created_at), STATUS_LABELS[o.status].label, TICKET_KINDS[o.kind].short, o.buyer_name, formatPhone(o.buyer_phone), o.buyer_email ?? '', o.age ?? '', o.instagram ?? '',
        o.product_name ?? '', ACCESS_LABELS[o.access].short, o.quantity, (o.paid_amount_cents ?? o.amount_cents) / 100, formatDate(o.paid_at),
        o.tickets.map((t) => t.ticket_code).join(' '), o.attendee_names.join(' | '), o.source, o.notes ?? '',
      ]),
    ];
    downloadCsv(`rocket-gala-pedidos-${new Date().toISOString().slice(0, 10)}.csv`, rows);
  };

  const exportCheckinList = (event: 'gala' | 'day') => {
    const rows = [['Convidado', 'Código', 'Tipo', 'Acesso', 'Comprador', 'WhatsApp', 'Check-in']];
    for (const o of orders.filter((x) => x.status === 'paid')) {
      for (const t of o.tickets.filter((x) => x.status === 'issued' && (x.access === 'both' || x.access === event))) {
        rows.push([t.attendee_name, t.ticket_code, TICKET_KINDS[t.kind].short, ACCESS_LABELS[t.access].short, o.buyer_name, formatPhone(o.buyer_phone), formatDate(event === 'gala' ? t.checkin_gala_at : t.checkin_day_at)]);
      }
    }
    rows.sort((a, b) => (a === rows[0] ? -1 : b === rows[0] ? 1 : a[0].localeCompare(b[0], 'pt-BR')));
    downloadCsv(`lista-checkin-${event === 'gala' ? 'rocket-gala' : 'rocket-day'}.csv`, rows);
  };

  return (
    <div className="space-y-6">
      {/* RESUMO */}
      <section className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-2">
        {[
          ['Pedidos pagos', String(stats.paidOrders), 'text-emerald-400'],
          ['Receita', formatPrice(stats.revenue), 'text-[#C9A45C]'],
          ['Ingressos válidos', String(stats.tickets), 'text-[#F3ECE2]'],
          ['Acesso Gala', String(stats.gala), 'text-[#F3ECE2]'],
          ['Acesso Day', String(stats.day), 'text-[#F3ECE2]'],
          ['Cortesias/equipe', String(stats.courtesy), 'text-[#F3ECE2]'],
          ['Pix pendentes', String(stats.pending), 'text-amber-300'],
        ].map(([label, value, color]) => (
          <div key={label} className="bg-[#160F10] border border-[#2A1A1C] p-3">
            <span className="font-label text-[7px] text-[#7A6F66] block">{label}</span>
            <span className={`font-display text-xl block mt-1 ${color}`}>{value}</span>
          </div>
        ))}
      </section>

      {feedback && (
        <div className={`p-3 border text-xs flex items-center gap-2 ${feedback.ok ? 'border-emerald-500/50 bg-emerald-950/30 text-emerald-200' : 'border-red-500/50 bg-red-950/30 text-red-200'}`}>
          {feedback.ok ? <CheckCircle2 className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* AÇÕES */}
      <section className="flex flex-wrap items-center gap-2">
        <button onClick={() => setShowCourtesy((v) => !v)} className="btn-gold px-4 py-2.5 text-[9px] flex items-center gap-2">
          <Gift className="w-3.5 h-3.5" /> Emitir cortesia / voluntário
        </button>
        <button onClick={exportOrders} className="btn-gold-outline px-4 py-2.5 text-[9px] flex items-center gap-2">
          <Download className="w-3.5 h-3.5" /> Exportar pedidos (CSV)
        </button>
        <button onClick={() => exportCheckinList('gala')} className="btn-gold-outline px-4 py-2.5 text-[9px] flex items-center gap-2">
          <FileDown className="w-3.5 h-3.5" /> Lista check-in Gala
        </button>
        <button onClick={() => exportCheckinList('day')} className="btn-gold-outline px-4 py-2.5 text-[9px] flex items-center gap-2">
          <FileDown className="w-3.5 h-3.5" /> Lista check-in Day
        </button>
        <button onClick={() => setShowTools((v) => !v)} className="btn-gold-outline px-4 py-2.5 text-[9px] flex items-center gap-2">
          <Mail className="w-3.5 h-3.5" /> E-mail: teste & cota
        </button>
        <button onClick={refresh} className="ml-auto p-2.5 border border-[#2A1A1C] hover:border-[#C9A45C] text-[#B8ADA0]" title="Atualizar">
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </section>

      {showCourtesy && <CourtesyForm password={password} onDone={(text, ok) => { notify(ok, text); if (ok) void load(); }} />}
      {showTools && <EmailTools password={password} />}

      {/* FILTROS */}
      <section className="flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-[#7A6F66] absolute left-3 top-3" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar por nome, e-mail, WhatsApp, código do ingresso ou convidado" className="input-gala pl-10" />
        </div>
        <div className="sm:w-56">
        <Select value={status} onValueChange={(v) => setStatus(v as StatusFilter)}>
          <SelectTrigger aria-label="Filtrar por status"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todos os status</SelectItem>
            <SelectItem value="paid">Pagos</SelectItem>
            <SelectItem value="pending">Aguardando Pix</SelectItem>
            <SelectItem value="expired">Expirados</SelectItem>
            <SelectItem value="cancelled">Cancelados</SelectItem>
            <SelectItem value="duplicate">Duplicados</SelectItem>
          </SelectContent>
        </Select>
        </div>
      </section>

      {error && (
        <div className="p-4 border border-red-500/50 bg-red-950/30 text-xs text-red-200">{error}</div>
      )}

      {/* LISTA */}
      <section className="space-y-2">
        <p className="font-label text-[8px] text-[#7A6F66]">{filtered.length} de {orders.length} pedidos</p>
        {filtered.map((order) => {
          const open = expanded === order.id;
          const st = STATUS_LABELS[order.status];
          return (
            <article key={order.id} className="bg-[#160F10] border border-[#2A1A1C] hover:border-[#C9A45C]/40 transition-colors">
              <button onClick={() => setExpanded(open ? null : order.id)} className="w-full text-left p-4 grid grid-cols-[1fr_auto] md:grid-cols-[2fr_1.6fr_1fr_1fr_auto] gap-3 items-center">
                <div className="min-w-0">
                  <span className="font-display text-sm normal-case tracking-normal block truncate">{order.buyer_name}</span>
                  <span className="text-[10px] text-[#B8ADA0] block truncate">{order.buyer_email ?? '—'} · {formatPhone(order.buyer_phone)}</span>
                </div>
                <div className="hidden md:block min-w-0">
                  <span className="text-xs block truncate">{order.product_name ?? TICKET_KINDS[order.kind].label}</span>
                  <span className="font-label text-[7px] text-[#C9A45C] block">{ACCESS_LABELS[order.access].short} · {order.quantity} {order.quantity > 1 ? 'pessoas' : 'pessoa'}</span>
                </div>
                <div className="hidden md:block">
                  <span className="font-display text-sm text-[#C9A45C] block">{order.kind === 'paid' ? formatPrice(order.paid_amount_cents ?? order.amount_cents) : TICKET_KINDS[order.kind].short}</span>
                  <span className="text-[9px] text-[#7A6F66] block">{formatDate(order.created_at)}</span>
                </div>
                <div className="hidden md:block">
                  <span className={`inline-block border px-2 py-0.5 font-label text-[7px] ${st.color}`}>{st.label}</span>
                </div>
                <div className="flex items-center gap-2 justify-self-end">
                  <span className={`md:hidden inline-block border px-2 py-0.5 font-label text-[7px] ${st.color}`}>{st.label}</span>
                  <ChevronDown className={`w-4 h-4 text-[#C9A45C] transition-transform ${open ? 'rotate-180' : ''}`} />
                </div>
              </button>

              {open && (
                <div className="border-t border-[#2A1A1C] p-4 space-y-4 text-xs">
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-[11px]">
                    <Info label="Pedido" value={order.id.slice(0, 8)} />
                    <Info label="Criado" value={formatDate(order.created_at)} />
                    <Info label="Pago em" value={formatDate(order.paid_at)} />
                    <Info label="Gateway" value={`${order.provider ?? '—'}${order.transaction_id ? ` · ${order.transaction_id.slice(0, 18)}` : ''}`} />
                    <Info label="Origem" value={order.source} />
                    <Info label="Idade" value={order.age ? String(order.age) : '—'} />
                    <Info label="Instagram" value={order.instagram ?? '—'} />
                    <Info label="Reserva até" value={formatDate(order.reserved_until)} />
                  </div>

                  {/* INGRESSOS */}
                  {order.tickets.length > 0 ? (
                    <div className="border border-[#2A1A1C]">
                      {order.tickets.map((t) => (
                        <div key={t.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2 border-b border-[#2A1A1C] last:border-b-0">
                          <span className="font-display text-xs text-[#C9A45C] tracking-[0.15em]">{t.ticket_code}</span>
                          <span className={t.status === 'cancelled' ? 'line-through text-[#7A6F66]' : ''}>{t.attendee_name}</span>
                          <span className="font-label text-[7px] text-[#B8ADA0]">{ACCESS_LABELS[t.access].short}</span>
                          <span className="font-label text-[7px]" style={{ color: TICKET_KINDS[t.kind].color }}>{TICKET_KINDS[t.kind].short}</span>
                          {t.access !== 'day' && <span className={`font-label text-[7px] ${t.checkin_gala_at ? 'text-emerald-400' : 'text-[#7A6F66]'}`}>Gala: {t.checkin_gala_at ? formatDate(t.checkin_gala_at) : 'não entrou'}</span>}
                          {t.access !== 'gala' && <span className={`font-label text-[7px] ${t.checkin_day_at ? 'text-emerald-400' : 'text-[#7A6F66]'}`}>Day: {t.checkin_day_at ? formatDate(t.checkin_day_at) : 'não entrou'}</span>}
                          <span className="ml-auto flex items-center gap-2">
                            <button onClick={() => void runTicketAction(t, 'rename_ticket')} className="text-[9px] text-[#B8ADA0] hover:text-[#F3ECE2] underline">renomear</button>
                            {t.status === 'issued' ? (
                              <button onClick={() => void runTicketAction(t, 'cancel_ticket')} className="text-[9px] text-red-300 hover:text-red-200 underline">cancelar</button>
                            ) : (
                              <button onClick={() => void runTicketAction(t, 'restore_ticket')} className="text-[9px] text-emerald-300 underline">reativar</button>
                            )}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-[11px] text-[#B8ADA0]">Convidados: {order.attendee_names.join(' · ')} — ingressos são emitidos quando o pagamento confirma.</p>
                  )}

                  {/* AÇÕES DO PEDIDO */}
                  <div className="flex flex-wrap gap-2">
                    {order.status === 'paid' && (
                      <>
                        <button onClick={() => void downloadPdf(order)} className="btn-gold-outline px-3 py-2 text-[8px] flex items-center gap-1.5"><FileDown className="w-3 h-3" /> PDF dos ingressos</button>
                        <button onClick={() => void resendEmail(order)} disabled={busy === order.id} className="btn-gold-outline px-3 py-2 text-[8px] flex items-center gap-1.5"><Mail className="w-3 h-3" /> Reenviar e-mail</button>
                        <button onClick={() => void runAction(order.id, 'cancel', {}, `Cancelar o pedido de ${order.buyer_name}? Todos os ingressos deixam de valer. Estorno é manual no gateway.`)} className="px-3 py-2 text-[8px] font-label border border-red-500/40 text-red-300 hover:bg-red-950/40 flex items-center gap-1.5"><XCircle className="w-3 h-3" /> Cancelar pedido</button>
                      </>
                    )}
                    {(order.status === 'pending' || order.status === 'expired') && order.kind === 'paid' && (
                      <>
                        <button onClick={() => void runAction(order.id, 'approve', {}, `Aprovar MANUALMENTE o pedido de ${order.buyer_name} (${formatPrice(order.amount_cents)})?\n\nIsso emite os ingressos sem passar pelo gateway. Use só para pagamento recebido por fora.`)} disabled={busy === order.id} className="btn-gold px-3 py-2 text-[8px] flex items-center gap-1.5"><UserCheck className="w-3 h-3" /> Aprovar manualmente</button>
                        <button onClick={() => void runAction(order.id, 'delete', {}, `Excluir o pedido de ${order.buyer_name}?`)} className="px-3 py-2 text-[8px] font-label border border-[#2A1A1C] text-[#B8ADA0] hover:border-red-500/40 hover:text-red-300 flex items-center gap-1.5"><Trash2 className="w-3 h-3" /> Excluir</button>
                      </>
                    )}
                    {order.status === 'cancelled' && order.kind === 'paid' && (
                      <button onClick={() => void runAction(order.id, 'delete', {}, `Excluir definitivamente o pedido de ${order.buyer_name}?`)} className="px-3 py-2 text-[8px] font-label border border-[#2A1A1C] text-[#B8ADA0] hover:border-red-500/40 hover:text-red-300 flex items-center gap-1.5"><Trash2 className="w-3 h-3" /> Excluir</button>
                    )}
                    <button
                      onClick={() => {
                        const notes = prompt('Observação interna do pedido:', order.notes ?? '');
                        if (notes !== null) void runAction(order.id, 'note', { notes });
                      }}
                      className="px-3 py-2 text-[8px] font-label border border-[#2A1A1C] text-[#B8ADA0] hover:border-[#C9A45C]"
                    >
                      {order.notes ? `Obs: ${order.notes}` : 'Adicionar observação'}
                    </button>
                  </div>
                </div>
              )}
            </article>
          );
        })}
        {!loading && !filtered.length && <p className="text-xs text-[#7A6F66] py-8 text-center">Nenhum pedido encontrado.</p>}
      </section>
    </div>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <span className="font-label text-[7px] text-[#7A6F66] block">{label}</span>
      <span className="text-[#F3ECE2] break-all">{value}</span>
    </div>
  );
}

// ------------------------------------------------------------------------------
// Emissão de cortesia / voluntário
// ------------------------------------------------------------------------------
function CourtesyForm({ password, onDone }: { password: string; onDone: (text: string, ok: boolean) => void }) {
  const [kind, setKind] = useState<'courtesy' | 'volunteer'>('courtesy');
  const [access, setAccess] = useState<TicketAccess>('gala');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [note, setNote] = useState('');
  const [sendEmail, setSendEmail] = useState(true);
  const [loading, setLoading] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    const json = await adminFetch<{ alreadyIssued?: boolean; emailSent?: boolean; hasEmail?: boolean; ticket?: { ticket_code: string; name: string } }>(password, '/api/admin/courtesy', {
      method: 'POST',
      body: JSON.stringify({ kind, access, name, phone, email, note, sendEmail }),
    });
    setLoading(false);
    if (!json.success) return onDone(json.error ?? 'Erro ao emitir.', false);
    const code = json.ticket?.ticket_code ?? '';
    onDone(
      json.alreadyIssued
        ? `${json.ticket?.name} já tinha ingresso: ${code}.`
        : `${kind === 'volunteer' ? 'Voluntário' : 'Cortesia'} ${code} emitido para ${json.ticket?.name}${json.hasEmail ? (json.emailSent ? ' · e-mail enviado' : sendEmail ? ' · e-mail falhou (baixe o PDF)' : '') : ' · sem e-mail: baixe o PDF na lista e mande pelo WhatsApp'}.`,
      true
    );
    setName(''); setPhone(''); setEmail(''); setNote('');
  };

  return (
    <form onSubmit={submit} className="bg-[#160F10] border border-[#C9A45C]/50 p-5 space-y-4 text-xs">
      <div className="flex flex-wrap items-center gap-4">
        <span className="font-label text-[8px] text-[#C9A45C]">Emitir sem pagamento</span>
        <label className="flex items-center gap-2 cursor-pointer"><input type="radio" checked={kind === 'courtesy'} onChange={() => setKind('courtesy')} /> Cortesia (convidado)</label>
        <label className="flex items-center gap-2 cursor-pointer"><input type="radio" checked={kind === 'volunteer'} onChange={() => setKind('volunteer')} /> Voluntário (equipe)</label>
      </div>
      <p className="text-[10px] text-[#B8ADA0] leading-relaxed">
        {kind === 'volunteer'
          ? 'Gera um código RG-V-XXXXXX para a equipe. Só o nome é obrigatório. Conta como ingresso, mas não na receita.'
          : 'Gera um código RG-C-XXXXXX válido na portaria. Nome + WhatsApp obrigatórios. Com e-mail, o PDF vai automaticamente; sem e-mail, baixe o PDF e mande pelo WhatsApp.'}
      </p>
      <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nome completo *" required className="input-gala md:col-span-2" />
        <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder={kind === 'courtesy' ? 'WhatsApp com DDD *' : 'WhatsApp (opcional)'} className="input-gala" />
        <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="E-mail (opcional)" className="input-gala" />
        <Select value={access} onValueChange={(v) => setAccess(v as TicketAccess)}>
          <SelectTrigger aria-label="Tipo de acesso"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="gala">Acesso: Gala</SelectItem>
            <SelectItem value="day">Acesso: Day</SelectItem>
            <SelectItem value="both">Acesso: Gala + Day</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-5 gap-3 items-center">
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder={kind === 'volunteer' ? 'Função (ex.: som, recepção)' : 'Observação (ex.: pastor convidado)'} className="input-gala md:col-span-3" />
        <label className="flex items-center gap-2 text-[10px] text-[#B8ADA0] cursor-pointer"><input type="checkbox" checked={sendEmail} onChange={(e) => setSendEmail(e.target.checked)} /> Enviar e-mail se houver</label>
        <button type="submit" disabled={loading} className="btn-gold py-3 text-[9px]">{loading ? 'Emitindo...' : 'Emitir ingresso'}</button>
      </div>
    </form>
  );
}

// ------------------------------------------------------------------------------
// Teste de e-mail e cota do Resend
// ------------------------------------------------------------------------------
function EmailTools({ password }: { password: string }) {
  const [to, setTo] = useState('');
  const [result, setResult] = useState<string | null>(null);
  const [usage, setUsage] = useState<string | null>(null);

  useEffect(() => {
    adminFetch<{ summary?: string }>(password, '/api/admin/notifications/usage').then((json) => setUsage(json.success ? json.summary ?? '' : json.error ?? ''));
  }, [password]);

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    setResult('Enviando...');
    const json = await adminFetch<{ message?: string }>(password, '/api/admin/notifications/test-email', { method: 'POST', body: JSON.stringify({ to }) });
    setResult(json.success ? json.message ?? 'Enviado.' : json.error ?? 'Falhou.');
  };

  return (
    <div className="bg-[#160F10] border border-[#2A1A1C] p-5 space-y-3 text-xs">
      <p className="font-label text-[8px] text-[#C9A45C]">Cota do Resend: <span className="text-[#F3ECE2] normal-case tracking-normal">{usage ?? 'consultando...'}</span></p>
      <form onSubmit={send} className="flex flex-col sm:flex-row gap-2">
        <input type="email" value={to} onChange={(e) => setTo(e.target.value)} placeholder="Enviar e-mail de ingresso de teste para..." required className="input-gala flex-1" />
        <button type="submit" className="btn-gold-outline px-5 py-3 text-[9px]">Enviar teste</button>
      </form>
      {result && <p className="text-[10px] text-[#B8ADA0]">{result}</p>}
    </div>
  );
}
