'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, ChevronDown, ChevronUp, Lock, Plus, Save, Trash2, Trophy, UserPlus, X } from 'lucide-react';
import { AdminShell } from '@/components/AdminShell';
import { adminFetch } from '@/lib/admin-session';
import { AWARDS } from '@/lib/event';
import type { AdminAwardCategory, AdminAwardNominee } from '@/app/api/admin/votacao/route';
import type { AwardCategoryKind, AwardResults, PromoteWriteInResult } from '@/types/database';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';

interface CategoryForm {
  id?: string;
  slug: string;
  name: string;
  description: string;
  groupLabel: string;
  kind: AwardCategoryKind;
  sortOrder: string;
  votingClosesAt: string; // datetime-local
  isActive: boolean;
  allowWriteIn: boolean;
  pickCount: '1' | '2';
}

/** Nome livre da apuração sendo promovido a indicado (mini-form inline) */
interface PromoteForm {
  categoryId: string;
  key: string;
  name: string;
  subtitle: string;
}

type ResultCategory = AwardResults['categories'][number];
type ResultWriteIn = ResultCategory['writeIns'][number];

interface NomineeForm {
  id?: string;        // presente = edição
  categoryId: string;
  name: string;
  subtitle: string;
  imageUrl: string;
  sortOrder: string;
}

const emptyNominee = (categoryId: string, sortOrder: number): NomineeForm => ({ categoryId, name: '', subtitle: '', imageUrl: '', sortOrder: String(sortOrder) });

const EMPTY_CATEGORY: CategoryForm = { slug: '', name: '', description: '', groupLabel: '', kind: 'online', sortOrder: '10', votingClosesAt: '', isActive: true, allowWriteIn: true, pickCount: '1' };

function toLocalInput(iso: string | null) {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatDateTime(iso: string | null) {
  return iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
}

export default function VotingAdminPage() {
  return (
    <AdminShell tab="votacao" title="Premiação" subtitle={`Categorias, indicados e apuração · votação até ${AWARDS.closesShort}`}>
      {({ password }) => <VotingPanel password={password} />}
    </AdminShell>
  );
}

function VotingPanel({ password }: { password: string }) {
  const [categories, setCategories] = useState<AdminAwardCategory[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [form, setForm] = useState<CategoryForm | null>(null);
  const [nomineeForm, setNomineeForm] = useState<NomineeForm | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [results, setResults] = useState<AwardResults | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [bulkClosesAt, setBulkClosesAt] = useState('');

  const load = useCallback(
    () =>
      adminFetch<{ data?: AdminAwardCategory[] }>(password, '/api/admin/votacao').then((json) => {
        if (json.success && json.data) {
          setCategories(json.data);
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

  const edit = (c: AdminAwardCategory) =>
    setForm({
      id: c.id, slug: c.slug, name: c.name, description: c.description ?? '', groupLabel: c.group_label ?? '', kind: c.kind,
      sortOrder: String(c.sort_order), votingClosesAt: toLocalInput(c.voting_closes_at), isActive: c.is_active, allowWriteIn: c.allow_write_in,
      pickCount: String(c.pick_count) as CategoryForm['pickCount'],
    });

  const saveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    const payload = {
      id: form.id,
      slug: form.slug,
      name: form.name,
      description: form.description,
      group_label: form.groupLabel,
      kind: form.kind,
      sort_order: Number(form.sortOrder),
      voting_closes_at: form.votingClosesAt ? new Date(form.votingClosesAt).toISOString() : null,
      is_active: form.isActive,
      allow_write_in: form.allowWriteIn,
      pick_count: Number(form.pickCount),
    };
    setSaving(true);
    const json = await adminFetch(password, '/api/admin/votacao', { method: form.id ? 'PATCH' : 'POST', body: JSON.stringify(payload) });
    setSaving(false);
    notify(json.success, json.success ? 'Salvo.' : json.error ?? 'Erro ao salvar.');
    if (json.success) {
      setForm(null);
      void load();
    }
  };

  const toggleActive = async (c: AdminAwardCategory) => {
    const json = await adminFetch(password, '/api/admin/votacao', { method: 'PATCH', body: JSON.stringify({ id: c.id, is_active: !c.is_active }) });
    notify(json.success, json.success ? (c.is_active ? 'Categoria pausada.' : 'Categoria ativada.') : json.error ?? 'Erro.');
    void load();
  };

  const removeCategory = async (c: AdminAwardCategory) => {
    if (!confirm(`Excluir "${c.name}" e seus indicados? Só funciona se não houver votos; caso contrário, desative.`)) return;
    const json = await adminFetch(password, `/api/admin/votacao?id=${c.id}`, { method: 'DELETE' });
    notify(json.success, json.success ? 'Excluída.' : json.error ?? 'Erro.');
    void load();
  };

  const closeAll = async () => {
    if (!confirm('Encerrar a votação agora em todas as categorias online abertas? O site deixa de aceitar votos imediatamente.')) return;
    const json = await adminFetch<{ closed?: number }>(password, '/api/admin/votacao', { method: 'PATCH', body: JSON.stringify({ closeAll: true }) });
    const closed = json.closed ?? 0;
    notify(json.success, json.success ? `Votação encerrada em ${closed} ${closed === 1 ? 'categoria' : 'categorias'}.` : json.error ?? 'Erro.');
    void load();
  };

  const toggleSelected = (id: string) => setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  const allSelected = categories.length > 0 && selected.length === categories.length;

  // Mesmo prazo para todas as categorias marcadas (campo vazio = tirar o prazo)
  const applyBulkClosesAt = async () => {
    if (!selected.length) return;
    const label = bulkClosesAt ? `encerrar em ${formatDateTime(new Date(bulkClosesAt).toISOString())}` : 'tirar o prazo';
    if (!confirm(`Alterar ${selected.length} ${selected.length === 1 ? 'categoria' : 'categorias'}: ${label}?`)) return;
    setSaving(true);
    const json = await adminFetch<{ updated?: number }>(password, '/api/admin/votacao', {
      method: 'PATCH',
      body: JSON.stringify({ ids: selected, voting_closes_at: bulkClosesAt ? new Date(bulkClosesAt).toISOString() : null }),
    });
    setSaving(false);
    const updated = json.updated ?? 0;
    notify(json.success, json.success ? `Prazo alterado em ${updated} ${updated === 1 ? 'categoria' : 'categorias'}.` : json.error ?? 'Erro ao alterar o prazo.');
    if (json.success) {
      setSelected([]);
      setBulkClosesAt('');
      void load();
    }
  };

  const nextNomineeOrder = (c: AdminAwardCategory) => (c.nominees.at(-1)?.sort_order ?? 0) + 1;

  const editNominee = (n: AdminAwardNominee) =>
    setNomineeForm({ id: n.id, categoryId: n.category_id, name: n.name, subtitle: n.subtitle ?? '', imageUrl: n.image_url ?? '', sortOrder: String(n.sort_order) });

  const saveNominee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nomineeForm) return;
    const payload = {
      id: nomineeForm.id,
      category_id: nomineeForm.categoryId,
      name: nomineeForm.name,
      subtitle: nomineeForm.subtitle,
      image_url: nomineeForm.imageUrl,
      sort_order: Number(nomineeForm.sortOrder),
    };
    setSaving(true);
    const json = await adminFetch(password, '/api/admin/votacao/nominees', { method: nomineeForm.id ? 'PATCH' : 'POST', body: JSON.stringify(payload) });
    setSaving(false);
    notify(json.success, json.success ? (nomineeForm.id ? 'Indicado salvo.' : 'Indicado adicionado.') : json.error ?? 'Erro ao salvar.');
    if (json.success) {
      // Cadastro: mantém o formulário aberto na mesma categoria para o próximo. Edição: fecha.
      setNomineeForm(nomineeForm.id ? null : emptyNominee(nomineeForm.categoryId, Number(nomineeForm.sortOrder) + 1));
      void load();
    }
  };

  const toggleNominee = async (n: AdminAwardNominee) => {
    const json = await adminFetch(password, '/api/admin/votacao/nominees', { method: 'PATCH', body: JSON.stringify({ id: n.id, is_active: !n.is_active }) });
    notify(json.success, json.success ? (n.is_active ? 'Indicado oculto.' : 'Indicado visível.') : json.error ?? 'Erro.');
    void load();
  };

  const removeNominee = async (n: AdminAwardNominee) => {
    if (!confirm(`Excluir "${n.name}"? Só funciona se não houver votos; caso contrário, oculte.`)) return;
    const json = await adminFetch(password, `/api/admin/votacao/nominees?id=${n.id}`, { method: 'DELETE' });
    notify(json.success, json.success ? 'Excluído.' : json.error ?? 'Erro.');
    void load();
  };

  const loadResults = async () => {
    const json = await adminFetch<{ data?: AwardResults }>(password, '/api/admin/votacao/results');
    if (json.success && json.data) setResults(json.data);
    else notify(false, json.error ?? 'Erro na apuração.');
  };

  // Promove um nome livre a indicado e move os votos; recarrega apuração e categorias
  const promoteWriteIn = async (input: PromoteForm) => {
    const json = await adminFetch<PromoteWriteInResult>(password, '/api/admin/votacao/promote', { method: 'POST', body: JSON.stringify(input) });
    if (json.success) {
      const moved = json.moved ?? 0;
      notify(true, `${json.created ? 'Indicado criado' : 'Indicado já existia'}: ${moved} ${moved === 1 ? 'voto movido' : 'votos movidos'}.`);
      await Promise.all([load(), loadResults()]);
    } else notify(false, json.error ?? 'Erro ao promover.');
    return json.success;
  };

  const openCount = categories.filter((c) => c.open).length;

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
          Cada linha é uma categoria em <strong className="text-[#F3ECE2]">/votar</strong>. Só categorias <strong className="text-[#F3ECE2]">online</strong>, ativas, dentro do prazo e com indicados aparecem para o público.
          O resultado é secreto: só aparece aqui, na apuração.
        </p>
        <div className="flex items-center gap-2 shrink-0">
          {openCount > 0 && (
            <Button variant="outline" size="sm" onClick={() => void closeAll()} className="gap-2">
              <Lock className="size-3.5" /> Encerrar votação
            </Button>
          )}
          <Button variant="gold" size="sm" onClick={() => setForm({ ...EMPTY_CATEGORY, sortOrder: String((categories.at(-1)?.sort_order ?? 0) + 1) })} className="gap-2">
            <Plus className="size-3.5" /> Nova categoria
          </Button>
        </div>
      </div>

      {form && (
        <form onSubmit={saveCategory} className="gala-frame bg-[#160F10] p-5 space-y-4 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-label text-[8px] text-[#C9A45C]">{form.id ? 'Editar categoria' : 'Nova categoria'}</span>
            <button type="button" onClick={() => setForm(null)} className="text-[#B8ADA0] hover:text-[#F3ECE2]"><X className="w-4 h-4" /></button>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <Field label="Nome (aparece no site)" className="col-span-2"><input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required className="input-gala" /></Field>
            <Field label="Código (slug)"><input value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value })} required placeholder="ex.: melhor_ator" className="input-gala" /></Field>
            <Field label="Ordem"><input type="number" value={form.sortOrder} onChange={(e) => setForm({ ...form, sortOrder: e.target.value })} className="input-gala" /></Field>
            <Field label="Descrição (critério para o votante)" className="col-span-2 md:col-span-4"><input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className="input-gala" /></Field>
            <Field label="Grupo (ex.: Melhor Ator / Atriz)"><input value={form.groupLabel} onChange={(e) => setForm({ ...form, groupLabel: e.target.value })} className="input-gala" /></Field>
            <Field label="Tipo">
              <Select value={form.kind} onValueChange={(v) => setForm({ ...form, kind: v as AwardCategoryKind })}>
                <SelectTrigger aria-label="Tipo"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="online">Votada no site</SelectItem>
                  <SelectItem value="live">Decidida na festa</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field label="Encerra em"><input type="datetime-local" value={form.votingClosesAt} onChange={(e) => setForm({ ...form, votingClosesAt: e.target.value })} className="input-gala" /></Field>
            <Field label="Escolhas por voto (1 ou 2)">
              <Select value={form.pickCount} onValueChange={(v) => setForm({ ...form, pickCount: v as CategoryForm['pickCount'] })}>
                <SelectTrigger className="input-gala"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="1">1 pessoa</SelectItem>
                  <SelectItem value="2">2 pessoas (dupla)</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field label="Status">
              <div className="flex items-center gap-4 h-full text-[11px]">
                <label className="flex items-center gap-2 cursor-pointer"><input type="checkbox" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} /> Ativa</label>
                <label className="flex items-center gap-2 cursor-pointer" title="Mostra o card 'Outra pessoa' em /votar"><input type="checkbox" checked={form.allowWriteIn} onChange={(e) => setForm({ ...form, allowWriteIn: e.target.checked })} /> Aceita nome livre</label>
              </div>
            </Field>
          </div>
          <Button type="submit" variant="gold" disabled={saving} className="gap-2 w-full sm:w-auto"><Save className="size-3.5" /> {saving ? 'Salvando...' : 'Salvar'}</Button>
        </form>
      )}

      {categories.length > 0 && (
        <div className="gala-frame--thin bg-[#160F10] p-3 flex flex-col sm:flex-row sm:items-center gap-3 text-xs">
          <label className="flex items-center gap-2 cursor-pointer text-[#B8ADA0]">
            <input type="checkbox" checked={allSelected} onChange={() => setSelected(allSelected ? [] : categories.map((c) => c.id))} aria-label="Selecionar todas as categorias" />
            {selected.length ? `${selected.length} ${selected.length === 1 ? 'selecionada' : 'selecionadas'}` : 'Selecionar todas'}
          </label>
          {selected.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
              <span className="font-label text-[8px] text-[#7A6F66]">Encerra em</span>
              <input type="datetime-local" value={bulkClosesAt} onChange={(e) => setBulkClosesAt(e.target.value)} className="input-gala w-auto" aria-label="Nova data de encerramento" />
              <Button variant="gold" size="sm" onClick={() => void applyBulkClosesAt()} disabled={saving} className="gap-2"><Save className="size-3.5" /> {bulkClosesAt ? 'Aplicar prazo' : 'Remover prazo'}</Button>
              <Button variant="ghost" size="sm" onClick={() => setSelected([])} className="border border-[#2A1A1C] hover:border-[#C9A45C]">Limpar</Button>
            </div>
          )}
        </div>
      )}

      <div className="space-y-2">
        {categories.map((c) => {
          const isExpanded = expanded === c.id;
          return (
            <article key={c.id} className={`gala-frame--thin bg-[#160F10] p-4 ${c.is_active ? '' : 'opacity-60'}`}>
              <div className="grid grid-cols-2 md:grid-cols-[2fr_1fr_auto] gap-3 items-center">
                <div className="col-span-2 md:col-span-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <input type="checkbox" checked={selected.includes(c.id)} onChange={() => toggleSelected(c.id)} aria-label={`Selecionar ${c.name}`} />
                    <span className="font-display text-sm normal-case tracking-normal">{c.name}</span>
                    <CategoryStatus c={c} />
                    {c.pick_count === 2 && <Badge variant="outline" className="text-[7px] px-2 py-0.5 border-[#C9A45C]/50 text-[#C9A45C]">dupla</Badge>}
                    {c.kind === 'online' && c.allow_write_in && <Badge variant="muted" className="text-[7px] px-2 py-0.5">nome livre</Badge>}
                  </div>
                  <span className="text-[10px] text-[#B8ADA0] block mt-1">
                    {c.group_label ? `${c.group_label} · ` : ''}slug {c.slug}{c.voting_closes_at ? ` · até ${formatDateTime(c.voting_closes_at)}` : ''}
                  </span>
                </div>
                <div className="text-[11px]">
                  <span className="block">{c.nominees.length} {c.nominees.length === 1 ? 'indicado' : 'indicados'}</span>
                  <span className="text-[9px] text-[#7A6F66]">{c.votes} {c.votes === 1 ? 'voto' : 'votos'}</span>
                  {c.write_in_votes > 0 && <span className="text-[9px] text-amber-300/80 block">{c.write_in_votes} {c.write_in_votes === 1 ? 'voto' : 'votos'} em outros nomes</span>}
                </div>
                <div className="col-span-2 md:col-span-1 flex items-center gap-2 md:justify-self-end">
                  <Button variant="outline" size="sm" onClick={() => setExpanded(isExpanded ? null : c.id)} className="flex-1 md:flex-none gap-1">
                    Indicados {isExpanded ? <ChevronUp className="size-3" /> : <ChevronDown className="size-3" />}
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => edit(c)} className="flex-1 md:flex-none border border-[#2A1A1C] hover:border-[#C9A45C]">Editar</Button>
                  <Button variant="ghost" size="sm" onClick={() => void toggleActive(c)} className="flex-1 md:flex-none border border-[#2A1A1C] hover:border-[#C9A45C]">{c.is_active ? 'Pausar' : 'Ativar'}</Button>
                  <Button variant="ghost" size="icon" onClick={() => void removeCategory(c)} className="border border-[#2A1A1C] text-[#7A6F66] hover:text-red-300 hover:border-red-500/40" title="Excluir" aria-label="Excluir"><Trash2 className="size-3.5" /></Button>
                </div>
              </div>

              {isExpanded && (
                <div className="mt-4 pt-4 border-t border-[#2A1A1C] space-y-2">
                  {c.kind === 'live' && <p className="text-[10px] text-[#7A6F66]">Categoria decidida na festa: os indicados aqui são só para registro, o site não abre voto.</p>}
                  {c.nominees.map((n) => (
                    <div key={n.id} className={`flex items-center justify-between gap-3 text-xs ${n.is_active ? '' : 'opacity-50'}`}>
                      <div className="min-w-0">
                        <span className="block truncate">{n.name}{n.subtitle ? <span className="text-[#7A6F66]"> · {n.subtitle}</span> : null}</span>
                        <span className="text-[9px] text-[#7A6F66]">{n.votes} {c.pick_count === 2 ? (n.votes === 1 ? 'participação' : 'participações') : n.votes === 1 ? 'voto' : 'votos'}{n.image_url ? ' · com foto' : ''}</span>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <Button variant="ghost" size="sm" onClick={() => editNominee(n)} className="border border-[#2A1A1C] hover:border-[#C9A45C]">Editar</Button>
                        <Button variant="ghost" size="sm" onClick={() => void toggleNominee(n)} className="border border-[#2A1A1C] hover:border-[#C9A45C]">{n.is_active ? 'Ocultar' : 'Mostrar'}</Button>
                        <Button variant="ghost" size="icon" onClick={() => void removeNominee(n)} className="border border-[#2A1A1C] text-[#7A6F66] hover:text-red-300 hover:border-red-500/40" title="Excluir" aria-label="Excluir"><Trash2 className="size-3.5" /></Button>
                      </div>
                    </div>
                  ))}
                  {!c.nominees.length && <p className="text-[10px] text-[#7A6F66]">Nenhum indicado ainda. Sem indicados a categoria não aparece em /votar.</p>}

                  {nomineeForm?.categoryId === c.id ? (
                    <form onSubmit={saveNominee} className="pt-2 text-xs space-y-2">
                      <span className="font-label text-[7px] text-[#C9A45C] block">{nomineeForm.id ? 'Editar indicado' : 'Novo indicado'}</span>
                      <div className="grid grid-cols-2 md:grid-cols-[2fr_1fr_2fr_auto_auto] gap-2">
                        <input value={nomineeForm.name} onChange={(e) => setNomineeForm({ ...nomineeForm, name: e.target.value })} required placeholder="Nome do indicado" className="input-gala col-span-2 md:col-span-1" autoFocus />
                        <input value={nomineeForm.subtitle} onChange={(e) => setNomineeForm({ ...nomineeForm, subtitle: e.target.value })} placeholder="Complemento (GC, artista...)" className="input-gala" />
                        <input value={nomineeForm.imageUrl} onChange={(e) => setNomineeForm({ ...nomineeForm, imageUrl: e.target.value })} placeholder="Foto: /img/... ou https://..." className="input-gala" />
                        <input type="number" value={nomineeForm.sortOrder} onChange={(e) => setNomineeForm({ ...nomineeForm, sortOrder: e.target.value })} title="Ordem" aria-label="Ordem" className="input-gala md:w-16" />
                        <div className="col-span-2 md:col-span-1 flex items-center gap-2">
                          <Button type="submit" variant="gold" size="sm" disabled={saving} className="flex-1">{nomineeForm.id ? 'Salvar' : 'Adicionar'}</Button>
                          <Button type="button" variant="ghost" size="icon" onClick={() => setNomineeForm(null)} aria-label="Fechar"><X className="size-3.5" /></Button>
                        </div>
                      </div>
                    </form>
                  ) : (
                    <Button variant="outline" size="sm" onClick={() => setNomineeForm(emptyNominee(c.id, nextNomineeOrder(c)))} className="gap-2 mt-2">
                      <Plus className="size-3.5" /> Novo indicado
                    </Button>
                  )}
                </div>
              )}
            </article>
          );
        })}
        {!categories.length && !error && <p className="text-xs text-[#7A6F66] py-8 text-center">Nenhuma categoria. Rode a migração supabase/migrations/2026-12-02-votacao.rckt_gala.sql ou crie uma nova.</p>}
      </div>

      <section className="gala-frame bg-[#160F10] p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <span className="font-label text-[8px] text-[#C9A45C] flex items-center gap-2"><Trophy className="size-3" /> Apuração</span>
            <p className="text-[10px] text-[#7A6F66] mt-1">Contagem por indicado e sinais para a liderança. Empate é decidido pela organização.</p>
          </div>
          <Button variant="outline" size="sm" onClick={() => void loadResults()}>{results ? 'Atualizar apuração' : 'Ver apuração'}</Button>
        </div>
        {results && <ResultsPanel results={results} onPromote={promoteWriteIn} />}
      </section>
    </div>
  );
}

function CategoryStatus({ c }: { c: AdminAwardCategory }) {
  if (c.kind === 'live') return <Badge variant="muted" className="text-[7px] px-2 py-0.5">na festa</Badge>;
  if (c.open) return <Badge variant="outline" className="text-[7px] px-2 py-0.5 border-emerald-500/40 text-emerald-300">aberta</Badge>;
  return <Badge variant="outline" className="text-[7px] px-2 py-0.5 border-red-500/40 text-red-300">{c.is_active ? 'encerrada' : 'pausada'}</Badge>;
}

function Bar({ value, max }: { value: number; max: number }) {
  const pct = max > 0 ? Math.max(2, Math.round((value / max) * 100)) : 0;
  return (
    <div className="h-1.5 bg-[#0E0B0C] w-full">
      <div className="h-full bg-[#C9A45C]" style={{ width: `${pct}%` }} />
    </div>
  );
}

function ResultsPanel({ results, onPromote }: { results: AwardResults; onPromote: (input: PromoteForm) => Promise<boolean> }) {
  const a = results.audit;
  return (
    <div className="space-y-5 text-xs">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
        {[
          ['Votantes', String(a.voters)],
          ['Votos', String(a.votes)],
          ['Com ingresso pago', String(a.verified)],
          ['Gerado em', formatDateTime(results.generatedAt)],
        ].map(([label, value]) => (
          <div key={label} className="bg-[#0E0B0C] border border-[#2A1A1C] p-3">
            <span className="font-label text-[7px] text-[#7A6F66] block">{label}</span>
            <span className="font-display text-base text-[#C9A45C]">{value}</span>
          </div>
        ))}
      </div>

      <div className="grid md:grid-cols-2 gap-4">
        {results.categories.filter((c) => c.kind === 'online').map((c) => (
          <ResultCategoryCard key={c.id} category={c} onPromote={onPromote} />
        ))}
      </div>

      {(a.emailsWithManyPhones.length > 0 || a.topIps.length > 0) && (
        <div className="grid md:grid-cols-2 gap-4">
          <div className="bg-[#0E0B0C] border border-[#2A1A1C] p-4">
            <span className="font-label text-[7px] text-[#7A6F66] block mb-2">E-mails com mais de um WhatsApp</span>
            {a.emailsWithManyPhones.length ? a.emailsWithManyPhones.map((e) => (
              <div key={e.email} className="flex justify-between gap-2 text-[11px] py-0.5"><span className="truncate">{e.email}</span><span>{e.phones}</span></div>
            )) : <p className="text-[10px] text-[#7A6F66]">Nenhum.</p>}
          </div>
          <div className="bg-[#0E0B0C] border border-[#2A1A1C] p-4">
            <span className="font-label text-[7px] text-[#7A6F66] block mb-2">IPs com mais votantes</span>
            {a.topIps.map((i) => (
              <div key={i.ip} className="flex justify-between gap-2 text-[11px] py-0.5"><span className="truncate">{i.ip}</span><span>{i.voters} votantes · {i.votes} votos</span></div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** Quantos colocados aparecem antes de "Ver todos" */
const TOP_N = 3;

/**
 * Corta a lista (já ordenada por votos) nos TOP_N primeiros, mantendo quem empata com o último
 * colocado exibido, para o corte nunca esconder um empate no 3º lugar.
 */
function topWithTies<T extends { votes: number }>(list: T[], n: number): T[] {
  if (list.length <= n) return list;
  const cutoff = list[n - 1].votes;
  return list.filter((item, i) => i < n || item.votes === cutoff);
}

// Card de uma categoria na apuração: mostra só os 3 primeiros, com botão para expandir e ver todos
function ResultCategoryCard({ category: c, onPromote }: { category: ResultCategory; onPromote: (input: PromoteForm) => Promise<boolean> }) {
  const [expanded, setExpanded] = useState(false);
  // Líder = todos com a maior contagem; mais de um = empate (a liderança decide)
  // Em dupla, o ranking que decide é o dos pares; o por pessoa é só participações
  const isPairCategory = c.pickCount === 2;
  const ranking = isPairCategory ? c.pairs : c.nominees;
  const top = Math.max(...ranking.map((n) => n.votes), 0);
  const leaders = top > 0 ? ranking.filter((n) => n.votes === top).length : 0;
  const max = Math.max(top, 1);
  const personTop = Math.max(...c.nominees.map((n) => n.votes), 0);

  const pairsShown = expanded ? c.pairs : topWithTies(c.pairs, TOP_N);
  const nomineesShown = expanded ? c.nominees : topWithTies(c.nominees, TOP_N);
  const hiddenCount = (c.pairs.length - pairsShown.length) + (c.nominees.length - nomineesShown.length);
  const canToggle = expanded || hiddenCount > 0;

  return (
    <div className="bg-[#0E0B0C] border border-[#2A1A1C] p-4 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="font-display text-sm normal-case tracking-normal flex items-center gap-2">
          {c.name}
          {leaders > 1 && <Badge variant="outline" className="text-[7px] px-2 py-0.5 border-amber-400/50 text-amber-300">empate</Badge>}
        </span>
        <span className="text-[9px] text-[#7A6F66]">{c.total} {c.total === 1 ? 'voto' : 'votos'}</span>
      </div>
      {isPairCategory && pairsShown.map((p, i) => (
        <div key={`${p.a.id}-${p.b?.id ?? 'solo'}`}>
          <div className="flex items-center justify-between gap-2 text-[11px] mb-1">
            <span className={top > 0 && p.votes === top ? 'text-[#C9A45C]' : ''}>
              <span className="text-[#7A6F66] mr-1.5">{i + 1}º</span>
              {p.a.name}{p.b ? ` + ${p.b.name}` : ''}{!p.b && <span className="text-[#7A6F66]"> (voto avulso)</span>}
            </span>
            <span>{p.votes} {p.votes === 1 ? 'voto' : 'votos'}</span>
          </div>
          <Bar value={p.votes} max={max} />
        </div>
      ))}
      {isPairCategory && !c.pairs.length && <p className="text-[10px] text-[#7A6F66]">Nenhum voto em dupla ainda.</p>}
      {isPairCategory && c.nominees.length > 0 && <span className="font-label text-[7px] text-[#7A6F66] block pt-2">Participações em pares, por pessoa</span>}
      {nomineesShown.map((n, i) => (
        <div key={n.id} className={n.isActive ? '' : 'opacity-50'}>
          <div className="flex items-center justify-between gap-2 text-[11px] mb-1">
            <span className={!isPairCategory && top > 0 && n.votes === top ? 'text-[#C9A45C]' : ''}>
              {!isPairCategory && <span className="text-[#7A6F66] mr-1.5">{i + 1}º</span>}
              {n.name}
            </span>
            <span>{n.votes}</span>
          </div>
          <Bar value={n.votes} max={isPairCategory ? Math.max(personTop, 1) : max} />
        </div>
      ))}
      {!c.nominees.length && <p className="text-[10px] text-[#7A6F66]">Sem indicados.</p>}
      {canToggle && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setExpanded((v) => !v)}
          className="w-full h-7 text-[10px] border border-[#2A1A1C] hover:border-[#C9A45C] gap-1"
        >
          {expanded ? <>Mostrar só os {TOP_N} primeiros <ChevronUp className="size-3" /></> : <>Ver todos (+{hiddenCount}) <ChevronDown className="size-3" /></>}
        </Button>
      )}
      <WriteInResults category={c} leaderVotes={top} onPromote={onPromote} />
    </div>
  );
}

// "Outros nomes": nomes livres da categoria, com botão para promover cada um a indicado
function WriteInResults({ category, leaderVotes, onPromote }: { category: ResultCategory; leaderVotes: number; onPromote: (input: PromoteForm) => Promise<boolean> }) {
  const [form, setForm] = useState<PromoteForm | null>(null);
  const [saving, setSaving] = useState(false);
  if (!category.writeIns.length) return null;

  const startPromote = (w: ResultWriteIn) =>
    setForm({ categoryId: category.id, key: w.key, name: w.name, subtitle: w.instagrams[0] ? `@${w.instagrams[0]}` : '' });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    setSaving(true);
    const ok = await onPromote(form);
    setSaving(false);
    if (ok) setForm(null);
  };

  return (
    <div className="pt-2 mt-2 border-t border-[#2A1A1C] space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="font-label text-[7px] text-[#7A6F66] flex items-center gap-1"><UserPlus className="size-3" /> Outros nomes</span>
        <span className="text-[9px] text-[#7A6F66]">{category.writeInVotes} {category.writeInVotes === 1 ? 'voto' : 'votos'}</span>
      </div>
      {category.writeInVotes >= leaderVotes && (
        <p className="text-[10px] text-amber-300/90 leading-relaxed">
          Os votos em outros nomes empatam ou superam o líder. Promova os mais votados a indicado antes de fechar o resultado.
        </p>
      )}
      {category.writeIns.map((w) => (
        <div key={w.key} className="text-[11px]">
          <div className="flex items-center justify-between gap-2">
            <span className="min-w-0 truncate">
              {w.name}
              {w.instagrams.length > 0 && <span className="text-[#7A6F66]"> · {w.instagrams.map((i) => `@${i}`).join(' ')}</span>}
            </span>
            <span className="flex items-center gap-2 shrink-0">
              <span>{w.votes}</span>
              <Button variant="ghost" size="sm" onClick={() => startPromote(w)} className="border border-[#2A1A1C] hover:border-[#C9A45C] h-6 px-2 text-[10px]">Promover a indicado</Button>
            </span>
          </div>
          {form?.key === w.key && (
            <form onSubmit={submit} className="mt-2 grid grid-cols-1 sm:grid-cols-[2fr_1fr_auto] gap-2">
              <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required maxLength={120} placeholder="Nome do indicado" className="input-gala" autoFocus />
              <input value={form.subtitle} onChange={(e) => setForm({ ...form, subtitle: e.target.value })} placeholder="Complemento (GC, @...)" className="input-gala" />
              <div className="flex items-center gap-2">
                <Button type="submit" variant="gold" size="sm" disabled={saving} className="flex-1">{saving ? 'Promovendo...' : 'Confirmar'}</Button>
                <Button type="button" variant="ghost" size="icon" onClick={() => setForm(null)} aria-label="Fechar"><X className="size-3.5" /></Button>
              </div>
            </form>
          )}
        </div>
      ))}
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
