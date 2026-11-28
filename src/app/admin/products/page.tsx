'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Plus, Save, Trash2, X } from 'lucide-react';
import { AdminShell } from '@/components/AdminShell';
import { adminFetch } from '@/lib/admin-session';
import { formatPrice } from '@/lib/payments/format';
import { ACCESS_LABELS } from '@/lib/event';
import type { AdminProduct } from '@/app/api/admin/products/route';
import type { TicketAccess } from '@/types/database';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';

interface FormState {
  id?: string;
  slug: string;
  name: string;
  description: string;
  price: string;          // em reais, ex.: "89,90"
  comparePrice: string;
  cardPrice: string;
  quantity: string;
  access: TicketAccess;
  badge: string;
  sortOrder: string;
  capacity: string;
  salesEndAt: string;     // datetime-local
  isActive: boolean;
}

const EMPTY: FormState = { slug: '', name: '', description: '', price: '', comparePrice: '', cardPrice: '', quantity: '1', access: 'gala', badge: '', sortOrder: '10', capacity: '', salesEndAt: '', isActive: true };

function toCents(value: string) {
  const n = Number(value.replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
}

function fromCents(cents: number | null) {
  return cents === null ? '' : (cents / 100).toFixed(2).replace('.', ',');
}

function toLocalInput(iso: string | null) {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function ProductsPage() {
  return (
    <AdminShell tab="products" title="Tipos & Preços" subtitle="O que está à venda no site">
      {({ password }) => <ProductsPanel password={password} />}
    </AdminShell>
  );
}

function ProductsPanel({ password }: { password: string }) {
  const [products, setProducts] = useState<AdminProduct[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(
    () =>
      adminFetch<{ data?: AdminProduct[] }>(password, '/api/admin/products').then((json) => {
        if (json.success && json.data) {
          setProducts(json.data);
          setError(null);
        } else setError(json.error ?? 'Erro ao carregar.');
      }),
    [password]
  );

  useEffect(() => {
    void load();
  }, [load]);

  const notify = (ok: boolean, text: string) => {
    setFeedback({ ok, text });
    setTimeout(() => setFeedback(null), 5000);
  };

  const edit = (p: AdminProduct) =>
    setForm({
      id: p.id, slug: p.slug, name: p.name, description: p.description ?? '', price: fromCents(p.price_cents), comparePrice: fromCents(p.compare_price_cents), cardPrice: fromCents(p.card_price_cents),
      quantity: String(p.quantity), access: p.access, badge: p.badge ?? '', sortOrder: String(p.sort_order), capacity: p.capacity === null ? '' : String(p.capacity),
      salesEndAt: toLocalInput(p.sales_end_at), isActive: p.is_active,
    });

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    const price = toCents(form.price);
    if (!Number.isFinite(price) || price <= 0) return notify(false, 'Preço inválido.');
    const comparePrice = form.comparePrice.trim() ? toCents(form.comparePrice) : null;
    if (comparePrice !== null && !Number.isFinite(comparePrice)) return notify(false, 'Preço "de" inválido.');
    const cardPrice = form.cardPrice.trim() ? toCents(form.cardPrice) : null;
    if (cardPrice !== null && !Number.isFinite(cardPrice)) return notify(false, 'Preço no cartão inválido.');

    const payload = {
      id: form.id,
      slug: form.slug,
      name: form.name,
      description: form.description,
      price_cents: price,
      compare_price_cents: comparePrice,
      card_price_cents: cardPrice,
      quantity: Number(form.quantity),
      access: form.access,
      badge: form.badge,
      sort_order: Number(form.sortOrder),
      capacity: form.capacity.trim() ? Number(form.capacity) : null,
      sales_end_at: form.salesEndAt ? new Date(form.salesEndAt).toISOString() : null,
      is_active: form.isActive,
    };

    setSaving(true);
    const json = await adminFetch(password, '/api/admin/products', { method: form.id ? 'PATCH' : 'POST', body: JSON.stringify(payload) });
    setSaving(false);
    notify(json.success, json.success ? 'Salvo.' : json.error ?? 'Erro ao salvar.');
    if (json.success) {
      setForm(null);
      void load();
    }
  };

  const toggleActive = async (p: AdminProduct) => {
    const json = await adminFetch(password, '/api/admin/products', { method: 'PATCH', body: JSON.stringify({ id: p.id, is_active: !p.is_active }) });
    notify(json.success, json.success ? (p.is_active ? 'Ingresso pausado.' : 'Ingresso ativado.') : json.error ?? 'Erro.');
    void load();
  };

  const remove = async (p: AdminProduct) => {
    if (!confirm(`Excluir "${p.name}"? Só funciona se não houver pedidos; caso contrário, desative.`)) return;
    const json = await adminFetch(password, `/api/admin/products?id=${p.id}`, { method: 'DELETE' });
    notify(json.success, json.success ? 'Excluído.' : json.error ?? 'Erro.');
    void load();
  };

  return (
    <div className="space-y-6">
      {feedback && (
        <div className={`p-3 border text-xs flex items-center gap-2 ${feedback.ok ? 'border-emerald-500/50 bg-emerald-950/30 text-emerald-200' : 'border-red-500/50 bg-red-950/30 text-red-200'}`}>
          {feedback.ok ? <CheckCircle2 className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />}
          <span>{feedback.text}</span>
        </div>
      )}
      {error && <div className="p-4 border border-red-500/50 bg-red-950/30 text-xs text-red-200">{error}</div>}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <p className="text-xs text-[#B8ADA0] max-w-xl leading-relaxed">
          Cada linha é um botão &ldquo;Comprar&rdquo; no site. <strong className="text-[#F3ECE2]">Limite</strong> vazio = sem limite; <strong className="text-[#F3ECE2]">data limite</strong> vazia = vende até o evento. Use os dois para criar lotes.
        </p>
        <Button variant="gold" size="sm" onClick={() => setForm({ ...EMPTY, sortOrder: String((products.at(-1)?.sort_order ?? 0) + 1) })} className="gap-2 shrink-0">
          <Plus className="size-3.5" /> Novo tipo
        </Button>
      </div>

      {form && (
        <form onSubmit={save} className="gala-frame bg-[#160F10] p-5 space-y-4 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-label text-[8px] text-[#C9A45C]">{form.id ? 'Editar ingresso' : 'Novo ingresso'}</span>
            <button type="button" onClick={() => setForm(null)} className="text-[#B8ADA0] hover:text-[#F3ECE2]"><X className="w-4 h-4" /></button>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <Field label="Nome (aparece no site)" className="col-span-2"><input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required className="input-gala" /></Field>
            <Field label="Código (slug)"><input value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value })} required placeholder="ex.: gala_lote2" className="input-gala" /></Field>
            <Field label="Ordem"><input type="number" value={form.sortOrder} onChange={(e) => setForm({ ...form, sortOrder: e.target.value })} className="input-gala" /></Field>
            <Field label="Descrição" className="col-span-2 md:col-span-4"><input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Entrada na Rocket Gala (18/12) com jantar" className="input-gala" /></Field>
            <Field label="Preço (R$)"><input value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} required placeholder="89,90" className="input-gala" /></Field>
            <Field label='Preço "de" (R$, opcional)'><input value={form.comparePrice} onChange={(e) => setForm({ ...form, comparePrice: e.target.value })} placeholder="119,80" className="input-gala" /></Field>
            <Field label="Preço no cartão (R$, vazio = só Pix)"><input value={form.cardPrice} onChange={(e) => setForm({ ...form, cardPrice: e.target.value })} placeholder="94,90" className="input-gala" /></Field>
            <Field label="Ingressos por compra"><input type="number" min={1} value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} className="input-gala" /></Field>
            <Field label="Acesso">
              <Select value={form.access} onValueChange={(v) => setForm({ ...form, access: v as TicketAccess })}>
                <SelectTrigger aria-label="Acesso"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="gala">Rocket Gala</SelectItem>
                  <SelectItem value="day">Rocket Day</SelectItem>
                  <SelectItem value="both">Gala + Day</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field label="Selo dourado (opcional)"><input value={form.badge} onChange={(e) => setForm({ ...form, badge: e.target.value })} placeholder="MAIS VANTAJOSO" className="input-gala" /></Field>
            <Field label="Limite de ingressos"><input type="number" min={0} value={form.capacity} onChange={(e) => setForm({ ...form, capacity: e.target.value })} placeholder="sem limite" className="input-gala" /></Field>
            <Field label="Vende até"><input type="datetime-local" value={form.salesEndAt} onChange={(e) => setForm({ ...form, salesEndAt: e.target.value })} className="input-gala" /></Field>
            <Field label="Status">
              <label className="flex items-center gap-2 h-full text-[11px] cursor-pointer"><input type="checkbox" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} /> À venda no site</label>
            </Field>
          </div>
          <Button type="submit" variant="gold" disabled={saving} className="gap-2 w-full sm:w-auto"><Save className="size-3.5" /> {saving ? 'Salvando...' : 'Salvar'}</Button>
        </form>
      )}

      <div className="space-y-2">
        {products.map((p) => (
          <article key={p.id} className={`gala-frame--thin bg-[#160F10] p-4 grid grid-cols-2 md:grid-cols-[2fr_1fr_1fr_1fr_auto] gap-3 items-center ${p.is_active ? '' : 'opacity-60'}`}>
            <div className="col-span-2 md:col-span-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-display text-sm normal-case tracking-normal">{p.name}</span>
                {p.badge && <Badge variant="gold" className="text-[7px] px-2 py-0.5">{p.badge}</Badge>}
                <Badge variant="outline" className={`text-[7px] px-2 py-0.5 ${p.available ? 'border-emerald-500/40 text-emerald-300' : 'border-red-500/40 text-red-300'}`}>{p.available ? 'à venda' : p.is_active ? 'esgotado/encerrado' : 'pausado'}</Badge>
              </div>
              <span className="text-[10px] text-[#B8ADA0] block mt-1">{p.description} · {ACCESS_LABELS[p.access].events} · {p.quantity} {p.quantity > 1 ? 'pessoas' : 'pessoa'} · slug {p.slug}</span>
            </div>
            <div>
              <span className="font-display text-base text-[#C9A45C] block">{formatPrice(p.price_cents)}</span>
              {p.compare_price_cents && <span className="text-[9px] text-[#7A6F66] line-through">{formatPrice(p.compare_price_cents)}</span>}
              <span className="block text-[9px] text-[#B8ADA0]">{p.card_price_cents ? `${formatPrice(p.card_price_cents)} no cartão` : 'só Pix'}</span>
            </div>
            <div className="text-[11px]">
              <span className="block">{p.sold} vendidos{p.reserved ? ` · ${p.reserved} em Pix` : ''}</span>
              <span className="text-[9px] text-[#7A6F66]">{p.capacity === null ? 'sem limite' : `limite ${p.capacity}`}{p.sales_end_at ? ` · até ${new Date(p.sales_end_at).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}` : ''}</span>
            </div>
            <div className="text-[11px]">
              <span className="font-label text-[7px] text-[#7A6F66] block">Receita</span>
              <span>{formatPrice(p.revenue_cents)}</span>
            </div>
            <div className="col-span-2 md:col-span-1 flex items-center gap-2 md:justify-self-end">
              <Button variant="outline" size="sm" onClick={() => edit(p)} className="flex-1 md:flex-none">Editar</Button>
              <Button variant="ghost" size="sm" onClick={() => void toggleActive(p)} className="flex-1 md:flex-none border border-[#2A1A1C] hover:border-[#C9A45C]">{p.is_active ? 'Pausar' : 'Ativar'}</Button>
              <Button variant="ghost" size="icon" onClick={() => void remove(p)} className="border border-[#2A1A1C] text-[#7A6F66] hover:text-red-300 hover:border-red-500/40" title="Excluir" aria-label="Excluir"><Trash2 className="size-3.5" /></Button>
            </div>
          </article>
        ))}
        {!products.length && !error && <p className="text-xs text-[#7A6F66] py-8 text-center">Nenhum tipo cadastrado. Rode o supabase/schema.sql (seção 12) ou crie um novo.</p>}
      </div>
    </div>
  );
}

function Field({ label, children, className = '' }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={className}>
      <span className="font-label text-[7px] text-[#B8ADA0] block mb-1.5">{label}</span>
      {children}
    </div>
  );
}
