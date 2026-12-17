'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, ChevronDown, Download, FileDown, Gift, Mail, MoreHorizontal, Pencil, RefreshCw, Search, Trash2, UserCheck, XCircle } from 'lucide-react';
import { AdminShell } from '@/components/AdminShell';
import { adminFetch } from '@/lib/admin-session';
import { formatPrice } from '@/lib/payments/format';
import { ACCESS_LABELS, PAYMENT_METHOD_LABELS } from '@/lib/event';
import { TICKET_KINDS } from '@/lib/tickets/kinds';
import type { AdminOrder, AdminOrdersResponse, AdminStats } from '@/app/api/admin/orders/route';
import type { OrderStatus, TicketAccess, Ticket } from '@/types/database';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';

type StatusFilter = 'all' | OrderStatus;
// Evento: "both" (Gala + Day) aparece nos dois filtros
type EventFilter = 'all' | 'gala' | 'day';

const EVENT_FILTERS: Array<{ value: EventFilter; label: string }> = [
  { value: 'all', label: 'Todos os eventos' },
  { value: 'gala', label: 'Ingressos Gala' },
  { value: 'day', label: 'Ingressos Day' },
];

function matchesEvent(access: TicketAccess, filter: EventFilter) {
  return filter === 'all' || access === 'both' || access === filter;
}

const STATUS_LABELS: Record<OrderStatus, { label: string; color: string }> = {
  paid: { label: 'Pago', color: 'text-emerald-400 border-emerald-500/40 bg-emerald-950/30' },
  pending: { label: 'Aguardando Pix', color: 'text-amber-300 border-amber-500/40 bg-amber-950/30' },
  expired: { label: 'Expirado', color: 'text-[#B8ADA0] border-[#2A1A1C] bg-[#0E0B0C]' },
  cancelled: { label: 'Cancelado', color: 'text-red-300 border-red-500/40 bg-red-950/30' },
  duplicate: { label: 'Duplicado', color: 'text-fuchsia-300 border-fuchsia-500/40 bg-fuchsia-950/30' },
  refunded: { label: 'Estornado', color: 'text-orange-300 border-orange-500/40 bg-orange-950/30' },
};

const STATUS_FILTERS: Array<{ value: StatusFilter; label: string }> = [
  { value: 'all', label: 'Todos' },
  { value: 'paid', label: 'Pagos' },
  { value: 'pending', label: 'Aguardando Pix' },
  { value: 'expired', label: 'Expirados' },
  { value: 'cancelled', label: 'Cancelados' },
  { value: 'duplicate', label: 'Duplicados' },
  { value: 'refunded', label: 'Estornados' },
];

const PAGE_SIZE = 100;
const SEARCH_DEBOUNCE_MS = 350;

function ordersQuery(status: StatusFilter, search: string, before?: string | null, exportAll = false) {
  const params = new URLSearchParams();
  if (status !== 'all') params.set('status', status);
  if (search.trim()) params.set('q', search.trim());
  if (before) params.set('before', before);
  if (exportAll) params.set('export', '1');
  const qs = params.toString();
  return `/api/admin/orders${qs ? `?${qs}` : ''}`;
}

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
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [nextBefore, setNextBefore] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [eventFilter, setEventFilter] = useState<EventFilter>('all');
  const [expanded, setExpanded] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [showCourtesy, setShowCourtesy] = useState(false);
  const [showTools, setShowTools] = useState(false);

  // Filtro e busca rodam no banco (admin_search_orders), 100 pedidos por página
  const load = useCallback(
    () =>
      adminFetch<AdminOrdersResponse>(password, ordersQuery(status, search)).then((json) => {
        if (json.success && json.data) {
          setOrders(json.data);
          setNextBefore(json.nextBefore ?? null);
          if (json.stats) setStats(json.stats);
          setError(null);
        } else setError(json.error ?? 'Erro ao carregar pedidos.');
        setLoading(false);
      }),
    [password, status, search]
  );

  const loadMore = async () => {
    if (!nextBefore || loadingMore) return;
    setLoadingMore(true);
    const json = await adminFetch<AdminOrdersResponse>(password, ordersQuery(status, search, nextBefore));
    setLoadingMore(false);
    if (json.success && json.data) {
      setOrders((prev) => [...prev, ...(json.data ?? [])]);
      setNextBefore(json.nextBefore ?? null);
    } else setError(json.error ?? 'Erro ao carregar mais pedidos.');
  };

  const refresh = () => {
    setLoading(true);
    void load();
  };

  // Digitação na busca espera um instante antes de consultar o servidor
  useEffect(() => {
    const timer = setTimeout(() => void load(), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [load]);

  // Tudo que o filtro atual alcança (sem paginação): para os CSVs
  const fetchAllForExport = async () => {
    const json = await adminFetch<AdminOrdersResponse>(password, ordersQuery(status, search, null, true));
    if (!json.success || !json.data) {
      notify(false, json.error ?? 'Erro ao exportar.');
      return null;
    }
    return json.data;
  };

  // O filtro de evento é local: o volume de pedidos é pequeno e evita mudar o SQL
  const visibleOrders = orders.filter((o) => matchesEvent(o.access, eventFilter));

  const notify = (ok: boolean, text: string) => {
    setFeedback({ ok, text });
    setTimeout(() => setFeedback(null), 6000);
  };

  const runAction = async (orderId: string, action: string, extra: Record<string, unknown> = {}, confirmText?: string) => {
    if (confirmText && !confirm(confirmText)) return;
    setBusy(orderId);
    const json = await adminFetch<{ ok?: boolean; message?: string }>(password, '/api/admin/orders', { method: 'POST', body: JSON.stringify({ action, orderId, ...extra }) });
    setBusy(null);
    // "Verificar no gateway" responde com sucesso mesmo sem pagamento: o servidor diz se o resultado é bom
    notify(json.success && (json.ok ?? true), json.message ?? (json.success ? 'Feito.' : json.error ?? 'Erro.'));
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

  const exportOrders = async () => {
    const fetched = await fetchAllForExport();
    if (!fetched) return;
    const all = fetched.filter((o) => matchesEvent(o.access, eventFilter));
    const rows = [
      ['Data', 'Status', 'Tipo', 'Comprador', 'WhatsApp', 'E-mail', 'Idade', 'Instagram', 'Ingresso', 'Acesso', 'Qtd', 'Pagamento', 'Valor', 'Pago em', 'Códigos', 'Convidados', 'Origem', 'Obs', 'Cupom', 'Desconto'],
      ...all.map((o) => [
        formatDate(o.created_at), STATUS_LABELS[o.status].label, TICKET_KINDS[o.kind].short, o.buyer_name, formatPhone(o.buyer_phone), o.buyer_email ?? '', o.age ?? '', o.instagram ?? '',
        o.product_name ?? '', ACCESS_LABELS[o.access].short, o.quantity, PAYMENT_METHOD_LABELS[o.payment_method ?? 'pix'].label, (o.paid_amount_cents ?? o.amount_cents) / 100, formatDate(o.paid_at),
        o.tickets.map((t) => t.ticket_code).join(' '), o.attendee_names.join(' | '), o.source, o.notes ?? '',
        // No fim da linha: colunas novas não deslocam as posições que planilhas e scripts já usam
        o.coupon_code ?? '', o.discount_cents > 0 ? o.discount_cents / 100 : '',
      ]),
    ];
    downloadCsv(`rocket-gala-pedidos-${new Date().toISOString().slice(0, 10)}.csv`, rows);
  };

  const exportCheckinList = async (event: 'gala' | 'day') => {
    const all = await fetchAllForExport();
    if (!all) return;
    const rows = [['Convidado', 'Código', 'Tipo', 'Acesso', 'Comprador', 'WhatsApp', 'Check-in']];
    for (const o of all.filter((x) => x.status === 'paid')) {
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
      <section className="-mx-4 px-4 md:mx-0 md:px-0 flex md:grid md:grid-cols-4 lg:grid-cols-7 gap-2 overflow-x-auto md:overflow-visible snap-x snap-mandatory no-scrollbar">
        {[
          ['Pedidos pagos', stats ? String(stats.paidOrders) : '—', 'text-emerald-400'],
          ['Receita', stats ? formatPrice(stats.revenue) : '—', 'text-[#C9A45C]'],
          ['Ingressos válidos', stats ? String(stats.tickets) : '—', 'text-[#F3ECE2]'],
          ['Acesso Gala', stats ? String(stats.gala) : '—', 'text-[#F3ECE2]'],
          ['Acesso Day', stats ? String(stats.day) : '—', 'text-[#F3ECE2]'],
          ['Cortesias/equipe', stats ? String(stats.courtesy) : '—', 'text-[#F3ECE2]'],
          ['Pagamentos pendentes', stats ? String(stats.pending) : '—', 'text-amber-300'],
        ].map(([label, value, color]) => (
          <div key={label} className="gala-frame--thin bg-[#160F10] p-3 min-w-[8.5rem] md:min-w-0 snap-start shrink-0 md:shrink">
            <span className="font-label text-[7px] text-[#7A6F66] block whitespace-nowrap">{label}</span>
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
      <section className="flex items-center gap-2">
        <Button variant="gold" size="sm" onClick={() => setShowCourtesy(true)} className="gap-2">
          <Gift className="size-3.5" />
          <span>Emitir cortesia</span>
          <span className="hidden lg:inline">/ voluntário</span>
        </Button>
        <div className="hidden md:flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => void exportOrders()} className="gap-2"><Download className="size-3.5" /> Exportar pedidos (CSV)</Button>
          <Button variant="outline" size="sm" onClick={() => void exportCheckinList('gala')} className="gap-2"><FileDown className="size-3.5" /> Lista check-in Gala</Button>
          <Button variant="outline" size="sm" onClick={() => void exportCheckinList('day')} className="gap-2"><FileDown className="size-3.5" /> Lista check-in Day</Button>
          <Button variant="outline" size="sm" onClick={() => setShowTools(true)} className="gap-2"><Mail className="size-3.5" /> E-mail: teste &amp; cota</Button>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" className="md:hidden gap-2" aria-label="Mais ações"><MoreHorizontal className="size-4" /> Mais</Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuLabel>Exportar</DropdownMenuLabel>
            <DropdownMenuItem onSelect={() => void exportOrders()}><Download /> Pedidos (CSV)</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void exportCheckinList('gala')}><FileDown /> Lista check-in Gala</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void exportCheckinList('day')}><FileDown /> Lista check-in Day</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => setShowTools(true)}><Mail /> E-mail: teste &amp; cota</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button variant="ghost" size="icon" onClick={refresh} className="ml-auto border border-[#2A1A1C] hover:border-[#C9A45C]" title="Atualizar" aria-label="Atualizar">
          <RefreshCw className={`size-4 ${loading ? 'animate-spin' : ''}`} />
        </Button>
      </section>

      <Dialog open={showCourtesy} onOpenChange={setShowCourtesy}>
        <DialogContent className="max-w-2xl p-6">
          <DialogHeader className="mb-4">
            <span className="font-label text-[8px] text-[#C9A45C]">Sem pagamento</span>
            <DialogTitle>Emitir cortesia / voluntário</DialogTitle>
            <DialogDescription>Gera um ingresso válido na portaria sem passar pelo Pix.</DialogDescription>
          </DialogHeader>
          <CourtesyForm password={password} onDone={(text, ok) => { notify(ok, text); if (ok) { setShowCourtesy(false); void load(); } }} />
        </DialogContent>
      </Dialog>

      <Dialog open={showTools} onOpenChange={setShowTools}>
        <DialogContent className="max-w-lg p-6">
          <DialogHeader className="mb-4">
            <DialogTitle>E-mail: teste &amp; cota</DialogTitle>
            <DialogDescription>Confere a cota do Resend e envia um ingresso de teste.</DialogDescription>
          </DialogHeader>
          <EmailTools password={password} />
        </DialogContent>
      </Dialog>

      {/* FILTROS */}
      <section className="space-y-2">
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#7A6F66] absolute left-3 top-3 pointer-events-none" />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Nome, e-mail, WhatsApp, código ou convidado" className="pl-10" />
          </div>
          <div className="w-36 sm:w-44">
            <Select value={eventFilter} onValueChange={(v) => setEventFilter(v as EventFilter)}>
              <SelectTrigger aria-label="Filtrar por evento"><SelectValue /></SelectTrigger>
              <SelectContent>
                {EVENT_FILTERS.map((f) => <SelectItem key={f.value} value={f.value}>{f.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="hidden sm:block sm:w-56">
            <Select value={status} onValueChange={(v) => setStatus(v as StatusFilter)}>
              <SelectTrigger aria-label="Filtrar por status"><SelectValue /></SelectTrigger>
              <SelectContent>
                {STATUS_FILTERS.map((f) => <SelectItem key={f.value} value={f.value}>{f.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        </div>
        {/* No celular: chips deslizantes em vez do select */}
        <div className="sm:hidden -mx-4 px-4 flex gap-1.5 overflow-x-auto no-scrollbar" role="tablist" aria-label="Filtrar por status">
          {STATUS_FILTERS.map((f) => {
            const active = status === f.value;
            return (
              <button
                key={f.value}
                role="tab"
                aria-selected={active}
                onClick={() => setStatus(f.value)}
                className={`shrink-0 px-3 py-1.5 rounded-full font-label text-[8px] border transition-colors ${active ? 'bg-[#C9A45C] text-[#0E0B0C] border-[#C9A45C]' : 'border-[#2A1A1C] text-[#B8ADA0] active:border-[#C9A45C]'}`}
              >
                {f.label}
              </button>
            );
          })}
        </div>
      </section>

      {error && (
        <div className="p-4 border border-red-500/50 bg-red-950/30 text-xs text-red-200">{error}</div>
      )}

      {/* LISTA */}
      <section className="space-y-2">
        <p className="font-label text-[8px] text-[#7A6F66]">
          {loading ? 'Carregando...' : `${visibleOrders.length}${nextBefore ? '+' : ''} ${visibleOrders.length === 1 ? 'pedido' : 'pedidos'}${stats ? ` · ${stats.total} no total` : ''}`}
        </p>
        {visibleOrders.map((order) => {
          const open = expanded === order.id;
          const st = STATUS_LABELS[order.status];
          return (
            <article key={order.id} className={`gala-frame--thin bg-[#160F10] transition-colors ${open ? 'bg-[#1A1113]' : ''}`}>
              <button onClick={() => setExpanded(open ? null : order.id)} className="w-full text-left p-4 grid grid-cols-[1fr_auto] md:grid-cols-[2fr_1.6fr_1fr_1fr_auto] gap-3 items-center cursor-pointer">
                <div className="min-w-0">
                  <span className="font-display text-sm normal-case tracking-normal block truncate">{order.buyer_name}</span>
                  <span className="text-[10px] text-[#B8ADA0] block truncate">{order.buyer_email ?? '—'} · {formatPhone(order.buyer_phone)}</span>
                  <span className="md:hidden text-[10px] text-[#C9A45C] block truncate mt-0.5">
                    {order.product_name ?? TICKET_KINDS[order.kind].label} · {order.kind === 'paid' ? formatPrice(order.paid_amount_cents ?? order.amount_cents) : TICKET_KINDS[order.kind].short} · {order.quantity} {order.quantity > 1 ? 'pessoas' : 'pessoa'}
                    {order.discount_cents > 0 && ` · cupom ${order.coupon_code ?? ''} −${formatPrice(order.discount_cents)}`}
                  </span>
                </div>
                <div className="hidden md:block min-w-0">
                  <span className="text-xs block truncate">{order.product_name ?? TICKET_KINDS[order.kind].label}</span>
                  <span className="font-label text-[7px] text-[#C9A45C] block">{ACCESS_LABELS[order.access].short} · {order.quantity} {order.quantity > 1 ? 'pessoas' : 'pessoa'}</span>
                </div>
                <div className="hidden md:block">
                  <span className="font-display text-sm text-[#C9A45C] block">{order.kind === 'paid' ? formatPrice(order.paid_amount_cents ?? order.amount_cents) : TICKET_KINDS[order.kind].short}</span>
                  <span className="text-[9px] text-[#7A6F66] block">{formatDate(order.created_at)}{order.kind === 'paid' ? ` · ${PAYMENT_METHOD_LABELS[order.payment_method ?? 'pix'].short}` : ''}</span>
                  {order.discount_cents > 0 && <span className="text-[9px] text-emerald-300 block truncate">cupom {order.coupon_code} −{formatPrice(order.discount_cents)}</span>}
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
                    <Info label="Pagamento" value={`${PAYMENT_METHOD_LABELS[order.payment_method ?? 'pix'].label}${order.capture_method && order.capture_method !== 'pix' ? ` · ${order.capture_method}` : ''}`} />
                    <Info label="Gateway" value={`${order.provider ?? '—'}${order.transaction_id ? ` · ${order.transaction_id.slice(0, 18)}` : ''}`} />
                    <Info label="Cupom" value={order.discount_cents > 0 ? `${order.coupon_code ?? '—'} · −${formatPrice(order.discount_cents)}` : '—'} />
                    <Info label="Origem" value={order.source} />
                    <Info label="Idade" value={order.age ? String(order.age) : '—'} />
                    <Info label="Instagram" value={order.instagram ?? '—'} />
                    <Info label="Reserva até" value={formatDate(order.reserved_until)} />
                  </div>

                  {/* INGRESSOS */}
                  {order.tickets.length > 0 ? (
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-2">
                      {order.tickets.map((t) => (
                        <div key={t.id} className={`gala-frame--thin bg-[#0E0B0C]/60 p-3 ${t.status === 'cancelled' ? 'opacity-60' : ''}`}>
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <span className="font-display text-xs text-[#C9A45C] tracking-[0.15em] block">{t.ticket_code}</span>
                              <span className={`block text-sm mt-0.5 ${t.status === 'cancelled' ? 'line-through text-[#7A6F66]' : ''}`}>{t.attendee_name}</span>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <Badge variant="outline">{ACCESS_LABELS[t.access].short}</Badge>
                              {t.kind !== 'paid' && <Badge variant="muted" style={{ color: TICKET_KINDS[t.kind].color }}>{TICKET_KINDS[t.kind].short}</Badge>}
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-2 font-label text-[7px]">
                            {t.access !== 'day' && <span className={t.checkin_gala_at ? 'text-emerald-400' : 'text-[#7A6F66]'}>Gala: {t.checkin_gala_at ? formatDate(t.checkin_gala_at) : 'não entrou'}</span>}
                            {t.access !== 'gala' && <span className={t.checkin_day_at ? 'text-emerald-400' : 'text-[#7A6F66]'}>Day: {t.checkin_day_at ? formatDate(t.checkin_day_at) : 'não entrou'}</span>}
                            <span className="ml-auto flex items-center gap-1">
                              <Button variant="ghost" size="sm" onClick={() => void runTicketAction(t, 'rename_ticket')} className="h-7 px-2 gap-1 text-[8px]"><Pencil className="size-3" /> renomear</Button>
                              {t.status === 'issued' ? (
                                <Button variant="ghost" size="sm" onClick={() => void runTicketAction(t, 'cancel_ticket')} className="h-7 px-2 text-[8px] text-red-300 hover:text-red-200">cancelar</Button>
                              ) : (
                                <Button variant="ghost" size="sm" onClick={() => void runTicketAction(t, 'restore_ticket')} className="h-7 px-2 text-[8px] text-emerald-300">reativar</Button>
                              )}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-[11px] text-[#B8ADA0]">Convidados: {order.attendee_names.join(' · ')} — ingressos são emitidos quando o pagamento confirma.</p>
                  )}

                  {/* AÇÕES DO PEDIDO */}
                  <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2">
                    {order.status === 'paid' && (
                      <>
                        <Button variant="outline" size="sm" onClick={() => void downloadPdf(order)} className="gap-1.5"><FileDown className="size-3" /> PDF</Button>
                        <Button variant="outline" size="sm" onClick={() => void resendEmail(order)} disabled={busy === order.id} className="gap-1.5"><Mail className="size-3" /> Reenviar e-mail</Button>
                        <Button variant="ghost" size="sm" onClick={() => void runAction(order.id, 'cancel', {}, `Cancelar o pedido de ${order.buyer_name}? Todos os ingressos deixam de valer. Estorno é manual no gateway.`)} className="gap-1.5 border border-red-500/40 text-red-300 hover:bg-red-950/40 hover:text-red-200"><XCircle className="size-3" /> Cancelar pedido</Button>
                      </>
                    )}
                    {(order.status === 'pending' || order.status === 'expired') && order.kind === 'paid' && (
                      <>
                        {order.provider_ref && order.payment_method !== 'card' && (
                          <Button variant="outline" size="sm" onClick={() => void runAction(order.id, 'verify')} disabled={busy === order.id} className="gap-1.5"><RefreshCw className="size-3" /> Verificar no gateway</Button>
                        )}
                        <Button variant="gold" size="sm" onClick={() => void runAction(order.id, 'approve', {}, `Aprovar MANUALMENTE o pedido de ${order.buyer_name} (${formatPrice(order.amount_cents)})?\n\nIsso emite os ingressos sem passar pelo gateway. Use só para pagamento recebido por fora.`)} disabled={busy === order.id} className="gap-1.5"><UserCheck className="size-3" /> Aprovar manualmente</Button>
                        <Button variant="ghost" size="sm" onClick={() => void runAction(order.id, 'delete', {}, `Excluir o pedido de ${order.buyer_name}?`)} className="gap-1.5 border border-[#2A1A1C] hover:border-red-500/40 hover:text-red-300"><Trash2 className="size-3" /> Excluir</Button>
                      </>
                    )}
                    {order.status === 'refunded' && (
                      <p className="col-span-2 sm:col-span-1 text-[10px] text-orange-300 self-center">Estornado no gateway{order.refunded_at ? ` em ${formatDate(order.refunded_at)}` : ''}: ingressos cancelados.</p>
                    )}
                    {order.status === 'cancelled' && order.kind === 'paid' && (
                      <Button variant="ghost" size="sm" onClick={() => void runAction(order.id, 'delete', {}, `Excluir definitivamente o pedido de ${order.buyer_name}?`)} className="gap-1.5 border border-[#2A1A1C] hover:border-red-500/40 hover:text-red-300"><Trash2 className="size-3" /> Excluir</Button>
                    )}
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        const notes = prompt('Observação interna do pedido:', order.notes ?? '');
                        if (notes !== null) void runAction(order.id, 'note', { notes });
                      }}
                      className="col-span-2 sm:col-span-1 border border-[#2A1A1C] hover:border-[#C9A45C] justify-start sm:justify-center text-left whitespace-normal h-auto"
                    >
                      {order.notes ? `Obs: ${order.notes}` : 'Adicionar observação'}
                    </Button>
                  </div>
                </div>
              )}
            </article>
          );
        })}
        {!loading && !orders.length && <p className="text-xs text-[#7A6F66] py-8 text-center">Nenhum pedido encontrado.</p>}
        {nextBefore && (
          <div className="flex justify-center pt-2">
            <Button variant="outline" size="sm" onClick={() => void loadMore()} disabled={loadingMore} className="gap-2">
              {loadingMore ? <RefreshCw className="size-3.5 animate-spin" /> : <ChevronDown className="size-3.5" />}
              {loadingMore ? 'Carregando...' : `Carregar mais ${PAGE_SIZE}`}
            </Button>
          </div>
        )}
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
    <form onSubmit={submit} className="space-y-4 text-xs">
      <div className="grid grid-cols-2 gap-2">
        {([['courtesy', 'Cortesia', 'convidado'], ['volunteer', 'Voluntário', 'equipe']] as const).map(([value, label, sub]) => (
          <button
            key={value}
            type="button"
            onClick={() => setKind(value)}
            aria-pressed={kind === value}
            className={`p-3 text-left rounded-lg [corner-shape:bevel] border transition-colors cursor-pointer ${kind === value ? 'border-[#C9A45C] bg-[#6B0F1A]/30' : 'border-[#2A1A1C] hover:border-[#C9A45C]/50'}`}
          >
            <span className={`font-display text-sm block ${kind === value ? 'text-[#C9A45C]' : ''}`}>{label}</span>
            <span className="font-label text-[7px] text-[#B8ADA0]">{sub}</span>
          </button>
        ))}
      </div>
      <p className="text-[10px] text-[#B8ADA0] leading-relaxed">
        {kind === 'volunteer'
          ? 'Gera um código RG-V-XXXXXX para a equipe. Só o nome é obrigatório. Conta como ingresso, mas não na receita.'
          : 'Gera um código RG-C-XXXXXX válido na portaria. Nome + WhatsApp obrigatórios. Com e-mail, o PDF vai automaticamente; sem e-mail, baixe o PDF e mande pelo WhatsApp.'}
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nome completo *" required className="sm:col-span-2" />
        <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder={kind === 'courtesy' ? 'WhatsApp com DDD *' : 'WhatsApp (opcional)'} />
        <Input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="E-mail (opcional)" />
        <Select value={access} onValueChange={(v) => setAccess(v as TicketAccess)}>
          <SelectTrigger aria-label="Tipo de acesso"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="gala">Acesso: Gala</SelectItem>
            <SelectItem value="day">Acesso: Day</SelectItem>
            <SelectItem value="both">Acesso: Gala + Day</SelectItem>
          </SelectContent>
        </Select>
        <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder={kind === 'volunteer' ? 'Função (ex.: som, recepção)' : 'Observação (ex.: pastor convidado)'} />
      </div>
      <div className="flex flex-col sm:flex-row sm:items-center gap-3">
        <label className="flex items-center gap-2 text-[10px] text-[#B8ADA0] cursor-pointer"><input type="checkbox" checked={sendEmail} onChange={(e) => setSendEmail(e.target.checked)} /> Enviar e-mail se houver</label>
        <Button type="submit" variant="gold" disabled={loading} className="sm:ml-auto">{loading ? 'Emitindo...' : 'Emitir ingresso'}</Button>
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
    <div className="space-y-3 text-xs">
      <p className="font-label text-[8px] text-[#C9A45C]">Cota do Resend: <span className="text-[#F3ECE2] normal-case tracking-normal">{usage ?? 'consultando...'}</span></p>
      <form onSubmit={send} className="flex flex-col sm:flex-row gap-2">
        <Input type="email" value={to} onChange={(e) => setTo(e.target.value)} placeholder="Enviar e-mail de ingresso de teste para..." required className="flex-1" />
        <Button type="submit" variant="outline" size="sm">Enviar teste</Button>
      </form>
      {result && <p className="text-[10px] text-[#B8ADA0]">{result}</p>}
    </div>
  );
}
