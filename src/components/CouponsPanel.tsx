'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, Check, CheckCircle2, Copy, Plus, Save, Send, Share2, Trash2, X } from 'lucide-react';
import { adminFetch } from '@/lib/admin-session';
import { formatPrice } from '@/lib/payments/format';
import { ACCESS_LABELS } from '@/lib/event';
import { whatsAppShareUrl } from '@/lib/coupons';
import { toLocalInput } from '@/lib/utils';
import { useCopy } from '@/lib/use-copy';
import type { AdminCoupon } from '@/app/api/admin/coupons/route';
import type { TicketAccess } from '@/types/database';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { Button } from './ui/button';
import { Badge } from './ui/badge';

const ALL = 'all';
type Scope = TicketAccess | typeof ALL;
type Notify = (ok: boolean, text: string) => void;

interface FormState {
  id?: string;
  code: string;
  percent: string;     // 1 a 90
  isActive: boolean;
  scope: Scope;        // 'all' = qualquer ingresso
  expiresAt: string;   // datetime-local, vazio = sem validade
  maxUses: string;     // vazio = sem limite
  requiresDayBuyer: boolean; // só quem comprou o Rocket Day (mesmo e-mail)
}

// Cupom novo nasce valendo só para a Gala, como o GALA20OFF do seed
const EMPTY: FormState = { code: '', percent: '20', isActive: true, scope: 'gala', expiresAt: '', maxUses: '', requiresDayBuyer: false };

function statusOf(c: AdminCoupon): { label: string; className: string } {
  if (!c.is_active) return { label: 'pausado', className: 'border-red-500/40 text-red-300' };
  if (c.expired) return { label: 'vencido', className: 'border-red-500/40 text-red-300' };
  if (c.exhausted) return { label: 'esgotado', className: 'border-red-500/40 text-red-300' };
  return { label: 'ativo', className: 'border-emerald-500/40 text-emerald-300' };
}

// Cupons de desconto (abaixo dos preços em /admin/products). Mesmo padrão do ProductsPanel:
// lista de cartões + formulário inline; renomear o código ou mudar o % é editar a própria linha.
export function CouponsPanel({ password }: { password: string }) {
  const [coupons, setCoupons] = useState<AdminCoupon[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [saving, setSaving] = useState(false);
  // Cupom com a área "Compartilhar" aberta
  const [sharing, setSharing] = useState<string | null>(null);

  const load = useCallback(
    () =>
      adminFetch<{ data?: AdminCoupon[] }>(password, '/api/admin/coupons').then((json) => {
        if (json.success && json.data) {
          setCoupons(json.data);
          setError(null);
        } else setError(json.error ?? 'Erro ao carregar os cupons.');
      }),
    [password]
  );

  useEffect(() => {
    void load();
  }, [load]);

  const notify: Notify = (ok, text) => {
    setFeedback({ ok, text });
    setTimeout(() => setFeedback(null), 5000);
  };

  const edit = (c: AdminCoupon) =>
    setForm({
      id: c.id,
      code: c.code,
      percent: String(c.percent_off),
      isActive: c.is_active,
      scope: c.applies_to_access ?? ALL,
      expiresAt: toLocalInput(c.expires_at),
      maxUses: c.max_uses === null ? '' : String(c.max_uses),
      requiresDayBuyer: c.requires_day_buyer,
    });

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    const percent = Number(form.percent);
    if (!Number.isInteger(percent) || percent < 1 || percent > 90) return notify(false, 'O desconto deve ser um número inteiro de 1 a 90.');
    const maxUses = form.maxUses.trim() ? Number(form.maxUses) : null;
    if (maxUses !== null && (!Number.isInteger(maxUses) || maxUses < 1)) return notify(false, 'O limite de usos deve ser 1 ou mais (vazio = sem limite).');

    const payload = {
      id: form.id,
      code: form.code,
      percent_off: percent,
      is_active: form.isActive,
      applies_to_access: form.scope === ALL ? null : form.scope,
      expires_at: form.expiresAt ? new Date(form.expiresAt).toISOString() : null,
      max_uses: maxUses,
      requires_day_buyer: form.requiresDayBuyer,
    };

    setSaving(true);
    const json = await adminFetch(password, '/api/admin/coupons', { method: form.id ? 'PATCH' : 'POST', body: JSON.stringify(payload) });
    setSaving(false);
    notify(json.success, json.success ? 'Salvo.' : json.error ?? 'Erro ao salvar.');
    if (json.success) {
      setForm(null);
      void load();
    }
  };

  const toggleActive = async (c: AdminCoupon) => {
    const json = await adminFetch(password, '/api/admin/coupons', { method: 'PATCH', body: JSON.stringify({ id: c.id, is_active: !c.is_active }) });
    notify(json.success, json.success ? (c.is_active ? 'Cupom pausado.' : 'Cupom ativado.') : json.error ?? 'Erro.');
    void load();
  };

  const remove = async (c: AdminCoupon) => {
    if (!confirm(`Excluir o cupom "${c.code}"? Os pedidos já feitos mantêm o desconto registrado. Para só parar de aceitar, use Pausar.`)) return;
    const json = await adminFetch(password, `/api/admin/coupons?id=${c.id}`, { method: 'DELETE' });
    notify(json.success, json.success ? 'Excluído.' : json.error ?? 'Erro.');
    void load();
  };

  return (
    <section className="space-y-6" aria-labelledby="coupons-title">
      {feedback && (
        <div className={`p-3 border text-xs flex items-center gap-2 ${feedback.ok ? 'border-emerald-500/50 bg-emerald-950/30 text-emerald-200' : 'border-red-500/50 bg-red-950/30 text-red-200'}`}>
          {feedback.ok ? <CheckCircle2 className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />}
          <span>{feedback.text}</span>
        </div>
      )}
      {error && <div className="p-4 border border-red-500/50 bg-red-950/30 text-xs text-red-200">{error}</div>}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-6 border-t border-[#C9A45C]/30">
        <div className="max-w-xl">
          <h2 id="coupons-title" className="font-display text-lg text-[#C9A45C]">
            Cupons de desconto
          </h2>
          <p className="text-xs text-[#B8ADA0] leading-relaxed mt-1">
            O desconto é percentual, vale em Pix e cartão e é aplicado pelo servidor sobre o preço da forma de pagamento escolhida. Pedidos pendentes mantêm o valor já cobrado; quem
            reaplicar o cupom recebe o novo valor.
          </p>
        </div>
        <Button variant="gold" size="sm" onClick={() => setForm({ ...EMPTY })} className="gap-2 shrink-0">
          <Plus className="size-3.5" /> Novo cupom
        </Button>
      </div>

      {form && (
        <form onSubmit={save} className="gala-frame bg-[#160F10] p-5 space-y-4 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-label text-[8px] text-[#C9A45C]">{form.id ? 'Editar cupom' : 'Novo cupom'}</span>
            <button type="button" onClick={() => setForm(null)} className="text-[#B8ADA0] hover:text-[#F3ECE2]" aria-label="Fechar">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <Field label="Código" className="col-span-2">
              <input
                value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
                required
                maxLength={40}
                placeholder="ex.: GALA20OFF"
                autoCapitalize="characters"
                autoComplete="off"
                spellCheck={false}
                className="input-gala"
              />
            </Field>
            <Field label="Desconto (%)">
              <input type="number" min={1} max={90} value={form.percent} onChange={(e) => setForm({ ...form, percent: e.target.value })} required className="input-gala" />
            </Field>
            <Field label="Status">
              <label className="flex items-center gap-2 h-full text-[11px] cursor-pointer">
                <input type="checkbox" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} /> Aceitando no site
              </label>
            </Field>
          </div>

          <label className="flex items-start gap-2 text-[11px] cursor-pointer">
            <input type="checkbox" className="mt-0.5" checked={form.requiresDayBuyer} onChange={(e) => setForm({ ...form, requiresDayBuyer: e.target.checked })} />
            <span>
              Só para quem comprou o ingresso do Rocket Day
              <span className="block text-[10px] text-[#7A6F66]">O comprador informa o mesmo e-mail da compra do Day (o combo também vale). Cortesia e voluntário não contam.</span>
            </span>
          </label>

          <details className="group border border-[#2A1A1C] p-3">
            <summary className="cursor-pointer font-label text-[8px] text-[#B8ADA0] select-none">Avançado: escopo, validade e limite de usos</summary>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mt-4">
              <Field label="Vale para" className="col-span-2">
                <Select value={form.scope} onValueChange={(v) => setForm({ ...form, scope: v as Scope })}>
                  <SelectTrigger aria-label="Vale para">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>Todos os ingressos</SelectItem>
                    <SelectItem value="gala">{ACCESS_LABELS.gala.label}</SelectItem>
                    <SelectItem value="day">{ACCESS_LABELS.day.label}</SelectItem>
                    <SelectItem value="both">{ACCESS_LABELS.both.label}</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
              <Field label="Vale até (vazio = sem validade)">
                <input type="datetime-local" value={form.expiresAt} onChange={(e) => setForm({ ...form, expiresAt: e.target.value })} className="input-gala" />
              </Field>
              <Field label="Limite de usos">
                <input type="number" min={1} value={form.maxUses} onChange={(e) => setForm({ ...form, maxUses: e.target.value })} placeholder="sem limite" className="input-gala" />
              </Field>
            </div>
            <p className="text-[10px] text-[#7A6F66] mt-3 leading-relaxed">
              O escopo segue o acesso do ingresso (Rocket Gala vale para o individual e o de 3 amigos). Um uso é um pedido pago ou com Pix ainda dentro da reserva; estorno e Pix vencido devolvem o uso.
            </p>
          </details>

          <Button type="submit" variant="gold" disabled={saving} className="gap-2 w-full sm:w-auto">
            <Save className="size-3.5" /> {saving ? 'Salvando...' : 'Salvar'}
          </Button>
        </form>
      )}

      <div className="space-y-2">
        {coupons.map((c) => {
          const status = statusOf(c);
          const open = sharing === c.id;
          return (
            <article key={c.id} className={`gala-frame--thin bg-[#160F10] p-4 space-y-4 ${c.is_active ? '' : 'opacity-70'}`}>
              <div className="grid grid-cols-2 md:grid-cols-[2fr_1fr_1fr_auto] gap-3 items-center">
                <div className="col-span-2 md:col-span-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-display text-base tracking-[0.15em] normal-case">{c.code}</span>
                    <Badge variant="gold" className="text-[7px] px-2 py-0.5">
                      {c.percent_off}% OFF
                    </Badge>
                    {c.requires_day_buyer && (
                      <Badge variant="outline" className="text-[7px] px-2 py-0.5 border-[#C9A45C]/50 text-[#C9A45C]">
                        só quem comprou o Day
                      </Badge>
                    )}
                    <Badge variant="outline" className={`text-[7px] px-2 py-0.5 ${status.className}`}>
                      {status.label}
                    </Badge>
                  </div>
                  <span className="text-[10px] text-[#B8ADA0] block mt-1">
                    {c.applies_to_access ? ACCESS_LABELS[c.applies_to_access].label : 'Todos os ingressos'}
                    {' · '}
                    {c.expires_at ? `até ${new Date(c.expires_at).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}` : 'sem validade'}
                    {' · '}
                    {c.max_uses === null ? 'sem limite de usos' : `limite ${c.max_uses}`}
                  </span>
                </div>
                <div className="text-[11px]">
                  <span className="font-label text-[7px] text-[#7A6F66] block">Usos</span>
                  <span>{c.max_uses === null ? c.uses : `${c.uses} de ${c.max_uses}`}</span>
                </div>
                <div className="text-[11px]">
                  <span className="font-label text-[7px] text-[#7A6F66] block">Desconto concedido</span>
                  <span>{formatPrice(c.discount_granted_cents)}</span>
                </div>
                <div className="col-span-2 md:col-span-1 flex items-center gap-2 md:justify-self-end">
                  <Button variant="outline" size="sm" onClick={() => setSharing(open ? null : c.id)} aria-expanded={open} className="flex-1 md:flex-none gap-1.5">
                    <Share2 className="size-3.5" /> Compartilhar
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => edit(c)} className="flex-1 md:flex-none">
                    Editar
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => void toggleActive(c)} className="flex-1 md:flex-none border border-[#2A1A1C] hover:border-[#C9A45C]">
                    {c.is_active ? 'Pausar' : 'Ativar'}
                  </Button>
                  <Button variant="ghost" size="icon" onClick={() => void remove(c)} className="border border-[#2A1A1C] text-[#7A6F66] hover:text-red-300 hover:border-red-500/40" title="Excluir" aria-label="Excluir">
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>
              </div>
              {open && <CouponShare coupon={c} password={password} notify={notify} />}
            </article>
          );
        })}
        {!coupons.length && !error && <p className="text-xs text-[#7A6F66] py-8 text-center">Nenhum cupom cadastrado. Rode a migração 2026-12-08-cupom no Supabase ou crie um novo.</p>}
      </div>
    </section>
  );
}

// Distribuição do cupom: link, mensagem pronta de WhatsApp e e-mail. Tudo UNITÁRIO: o admin copia,
// abre o WhatsApp ou digita um endereço (sem disparo em massa).
function CouponShare({ coupon, password, notify }: { coupon: AdminCoupon; password: string; notify: Notify }) {
  const { copied, copy } = useCopy();
  const [email, setEmail] = useState('');
  const [sending, setSending] = useState(false);

  const sendEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    setSending(true);
    const json = await adminFetch<{ message?: string }>(password, '/api/admin/coupons/send-email', {
      method: 'POST',
      body: JSON.stringify({ couponId: coupon.id, to: email }),
    });
    setSending(false);
    notify(json.success, json.success ? json.message ?? 'E-mail enviado.' : json.error ?? 'Falha ao enviar o e-mail.');
    if (json.success) setEmail('');
  };

  return (
    <div className="border-t border-[#2A1A1C] pt-4 grid gap-5 md:grid-cols-3 text-xs">
      <div className="space-y-2">
        <span className="font-label text-[7px] text-[#B8ADA0] block">Link com o cupom já aplicado</span>
        <p className="text-[10px] text-[#B8ADA0] break-all leading-relaxed">{coupon.share_url}</p>
        <Button variant="outline" size="sm" onClick={() => void copy(coupon.share_url)} className="w-full gap-1.5">
          {copied === coupon.share_url ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
          {copied === coupon.share_url ? 'Copiado' : 'Copiar link'}
        </Button>
      </div>

      <div className="space-y-2">
        <span className="font-label text-[7px] text-[#B8ADA0] block">Mensagem pronta de WhatsApp</span>
        <textarea readOnly value={coupon.whatsapp_text} rows={5} aria-label="Mensagem de WhatsApp" className="input-gala w-full resize-none text-[11px] leading-relaxed" />
        <div className="grid grid-cols-2 gap-2">
          <Button variant="outline" size="sm" onClick={() => void copy(coupon.whatsapp_text)} className="gap-1.5">
            {copied === coupon.whatsapp_text ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
            {copied === coupon.whatsapp_text ? 'Copiado' : 'Copiar'}
          </Button>
          <Button variant="gold" size="sm" asChild>
            <a href={whatsAppShareUrl(coupon.whatsapp_text)} target="_blank" rel="noopener noreferrer" aria-label="Abrir no WhatsApp" title="Abrir no WhatsApp">
              WhatsApp
            </a>
          </Button>
        </div>
      </div>

      <form onSubmit={sendEmail} className="space-y-2">
        <label htmlFor={`coupon-email-${coupon.id}`} className="font-label text-[7px] text-[#B8ADA0] block">
          Enviar por e-mail (um endereço)
        </label>
        <input
          id={`coupon-email-${coupon.id}`}
          type="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="pessoa@email.com"
          autoComplete="off"
          className="input-gala"
        />
        <Button type="submit" variant="gold" size="sm" disabled={sending || !email.trim()} className="w-full gap-1.5">
          <Send className="size-3.5" /> {sending ? 'Enviando...' : 'Enviar cupom'}
        </Button>
      </form>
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
