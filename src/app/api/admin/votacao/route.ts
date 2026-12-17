import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { isSupabaseConfigured } from '@/lib/payments';
import { checkAdminAuth } from '@/lib/admin-auth';
import { isUuid } from '@/lib/payments/service';
import { isAwardCategoryOpen } from '@/lib/awards';
import type { AwardCategory, AwardNominee } from '@/types/database';

const MAX_BULK = 100;

interface CategoryInput {
  slug?: unknown;
  name?: unknown;
  description?: unknown;
  group_label?: unknown;
  kind?: unknown;
  sort_order?: unknown;
  is_active?: unknown;
  voting_closes_at?: unknown;
  allow_write_in?: unknown;
  pick_count?: unknown;
}

export interface AdminAwardNominee extends AwardNominee {
  votes: number;
}

export interface AdminAwardCategory extends AwardCategory {
  nominees: AdminAwardNominee[];
  /** Total de votos (cédulas) da categoria, incluindo nomes livres. Em dupla, cada cédula conta uma vez */
  votes: number;
  /** Votos em nome livre ainda não promovidos a indicado */
  write_in_votes: number;
  /** Aceita voto agora (online + ativa + dentro do prazo) */
  open: boolean;
}

// Valida e normaliza os campos enviados pelo painel (partial = edição)
function parseInput(body: CategoryInput, partial: boolean) {
  const updates: Record<string, string | number | boolean | null> = {};
  const errors: string[] = [];
  const has = (key: keyof CategoryInput) => body[key] !== undefined;
  const optionalText = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

  if (!partial || has('name')) {
    if (typeof body.name !== 'string' || !body.name.trim()) errors.push('Nome é obrigatório.');
    else updates.name = body.name.trim();
  }
  if (!partial || has('slug')) {
    const slug = typeof body.slug === 'string' ? body.slug.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '') : '';
    if (!slug) errors.push('Código (slug) é obrigatório: só letras, números, _ e -.');
    else updates.slug = slug;
  }
  if (has('description')) updates.description = optionalText(body.description);
  if (has('group_label')) updates.group_label = optionalText(body.group_label);
  if (!partial || has('kind')) {
    if (!['online', 'live'].includes(body.kind as string)) errors.push('Tipo inválido.');
    else updates.kind = body.kind as string;
  }
  if (has('sort_order')) {
    if (typeof body.sort_order !== 'number' || !Number.isInteger(body.sort_order)) errors.push('Ordem deve ser um número inteiro.');
    else updates.sort_order = body.sort_order;
  }
  if (has('is_active')) {
    if (typeof body.is_active !== 'boolean') errors.push('Status inválido.');
    else updates.is_active = body.is_active;
  }
  if (has('allow_write_in')) {
    if (typeof body.allow_write_in !== 'boolean') errors.push('Opção de nome livre inválida.');
    else updates.allow_write_in = body.allow_write_in;
  }
  if (has('pick_count')) {
    if (body.pick_count !== 1 && body.pick_count !== 2) errors.push('Escolhas por voto deve ser 1 ou 2.');
    else updates.pick_count = body.pick_count;
  }
  if (has('voting_closes_at')) {
    if (body.voting_closes_at === null || body.voting_closes_at === '') updates.voting_closes_at = null;
    else if (typeof body.voting_closes_at !== 'string' || Number.isNaN(Date.parse(body.voting_closes_at))) errors.push('Data de encerramento inválida.');
    else updates.voting_closes_at = body.voting_closes_at;
  }

  return { updates, errors };
}

function dbErrorMessage(error: { code?: string; message: string }) {
  if (error.code === '23505') return 'Já existe uma categoria com esse código (slug).';
  if (error.code === '23503') return 'Já há votos registrados e não é possível excluir. Desative em vez disso.';
  return error.message;
}

// Categorias com indicados aninhados e contagem de votos (só o painel vê)
export async function GET(req: NextRequest) {
  if (!checkAdminAuth(req)) return NextResponse.json({ success: false, error: 'Não autorizado' }, { status: 401 });
  if (!isSupabaseConfigured()) return NextResponse.json({ success: false, error: 'Supabase não está configurado.' }, { status: 500 });

  try {
    const supabase = createAdminClient();
    // Contagem agregada no banco (award_vote_counts): nunca carrega os votos um a um
    const [categoriesRes, countsRes] = await Promise.all([
      supabase
        .from('award_categories')
        .select('*, award_nominees(*)')
        .order('sort_order', { ascending: true })
        .order('sort_order', { referencedTable: 'award_nominees', ascending: true })
        .returns<Array<AwardCategory & { award_nominees: AwardNominee[] }>>(),
      supabase.rpc('award_vote_counts'),
    ]);
    const error = categoriesRes.error || countsRes.error;
    if (error) {
      const hint = /award_/.test(error.message) ? ' Rode a migração supabase/migrations/2026-12-02-votacao.rckt_gala.sql.' : '';
      return NextResponse.json({ success: false, error: error.message + hint }, { status: 500 });
    }

    // Em dupla, award_vote_counts conta cada pessoa do par (participações): o total de cédulas vem de contagem própria
    const pairCategoryIds = (categoriesRes.data ?? []).filter((c) => c.pick_count === 2).map((c) => c.id);
    const pairTotals = await Promise.all(
      pairCategoryIds.map(async (id) => {
        const { count, error: countError } = await supabase.from('award_votes').select('id', { count: 'exact', head: true }).eq('category_id', id);
        if (countError) throw new Error(countError.message);
        return [id, count ?? 0] as const;
      })
    );

    const byNominee = new Map<string, number>();
    const byCategory = new Map<string, number>();
    const writeInByCategory = new Map<string, number>();
    const counts = (countsRes.data ?? []) as Array<{ category_id: string; nominee_id: string | null; votes: number | string }>;
    for (const row of counts) {
      const votes = Number(row.votes);
      // nominee_id nulo = votos em nome livre da categoria
      if (row.nominee_id) byNominee.set(row.nominee_id, votes);
      else writeInByCategory.set(row.category_id, votes);
      byCategory.set(row.category_id, (byCategory.get(row.category_id) ?? 0) + votes);
    }
    for (const [id, total] of pairTotals) byCategory.set(id, total);

    const now = Date.now();
    const data: AdminAwardCategory[] = (categoriesRes.data ?? []).map(({ award_nominees, ...c }) => ({
      ...c,
      nominees: award_nominees.map((n) => ({ ...n, votes: byNominee.get(n.id) ?? 0 })),
      votes: byCategory.get(c.id) ?? 0,
      write_in_votes: writeInByCategory.get(c.id) ?? 0,
      open: isAwardCategoryOpen(c, now),
    }));

    return NextResponse.json({ success: true, data });
  } catch (err) {
    return NextResponse.json({ success: false, error: err instanceof Error ? err.message : 'Erro ao listar' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  if (!checkAdminAuth(req)) return NextResponse.json({ success: false, error: 'Não autorizado' }, { status: 401 });
  if (!isSupabaseConfigured()) return NextResponse.json({ success: false, error: 'Supabase não está configurado.' }, { status: 500 });

  try {
    const { updates, errors } = parseInput((await req.json()) as CategoryInput, false);
    if (errors.length) return NextResponse.json({ success: false, error: errors.join(' ') }, { status: 400 });
    const { data, error } = await createAdminClient().from('award_categories').insert(updates).select('*').single();
    if (error) return NextResponse.json({ success: false, error: dbErrorMessage(error) }, { status: 400 });
    return NextResponse.json({ success: true, data });
  } catch (err) {
    return NextResponse.json({ success: false, error: err instanceof Error ? err.message : 'Erro ao criar' }, { status: 500 });
  }
}

// Edita uma categoria (id), o prazo de várias (ids + voting_closes_at) ou, com closeAll = true, encerra todas as online ainda abertas (close_award_voting)
export async function PATCH(req: NextRequest) {
  if (!checkAdminAuth(req)) return NextResponse.json({ success: false, error: 'Não autorizado' }, { status: 401 });
  if (!isSupabaseConfigured()) return NextResponse.json({ success: false, error: 'Supabase não está configurado.' }, { status: 500 });

  try {
    const { id, ids, closeAll, ...rest } = (await req.json()) as CategoryInput & { id?: string; ids?: unknown; closeAll?: boolean };
    const supabase = createAdminClient();

    // Prazo em lote: o mesmo voting_closes_at (ou null = sem prazo) para várias categorias de uma vez
    if (ids !== undefined) {
      if (!Array.isArray(ids) || !ids.length || ids.length > MAX_BULK || !ids.every((x) => typeof x === 'string' && isUuid(x))) {
        return NextResponse.json({ success: false, error: 'Selecione as categorias.' }, { status: 400 });
      }
      if (rest.voting_closes_at === undefined) return NextResponse.json({ success: false, error: 'Informe a data de encerramento.' }, { status: 400 });
      const { updates, errors } = parseInput({ voting_closes_at: rest.voting_closes_at }, true);
      if (errors.length) return NextResponse.json({ success: false, error: errors.join(' ') }, { status: 400 });
      const { data, error } = await supabase.from('award_categories').update(updates).in('id', ids as string[]).select('id');
      if (error) return NextResponse.json({ success: false, error: dbErrorMessage(error) }, { status: 400 });
      return NextResponse.json({ success: true, updated: data?.length ?? 0 });
    }

    if (closeAll === true) {
      const { data, error } = await supabase.rpc('close_award_voting');
      if (error) return NextResponse.json({ success: false, error: dbErrorMessage(error) }, { status: 400 });
      return NextResponse.json({ success: true, closed: Number(data ?? 0) });
    }

    if (!id || !isUuid(id)) return NextResponse.json({ success: false, error: 'Categoria inválida.' }, { status: 400 });
    const { updates, errors } = parseInput(rest, true);
    if (errors.length) return NextResponse.json({ success: false, error: errors.join(' ') }, { status: 400 });
    if (!Object.keys(updates).length) return NextResponse.json({ success: false, error: 'Nada para atualizar.' }, { status: 400 });
    // Trocar entre voto simples e dupla com votos já gravados deixaria a apuração inconsistente
    if (updates.pick_count !== undefined) {
      const [current, votes] = await Promise.all([
        supabase.from('award_categories').select('pick_count').eq('id', id).single(),
        supabase.from('award_votes').select('id', { count: 'exact', head: true }).eq('category_id', id),
      ]);
      if (current.data && current.data.pick_count !== updates.pick_count && (votes.count ?? 0) > 0) {
        return NextResponse.json({ success: false, error: 'Esta categoria já tem votos: não dá para mudar o número de escolhas por voto.' }, { status: 400 });
      }
    }
    const { data, error } = await supabase.from('award_categories').update(updates).eq('id', id).select('*').single();
    if (error) return NextResponse.json({ success: false, error: dbErrorMessage(error) }, { status: 400 });
    return NextResponse.json({ success: true, data });
  } catch (err) {
    return NextResponse.json({ success: false, error: err instanceof Error ? err.message : 'Erro ao atualizar' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  if (!checkAdminAuth(req)) return NextResponse.json({ success: false, error: 'Não autorizado' }, { status: 401 });
  if (!isSupabaseConfigured()) return NextResponse.json({ success: false, error: 'Supabase não está configurado.' }, { status: 500 });

  const id = req.nextUrl.searchParams.get('id') ?? '';
  if (!isUuid(id)) return NextResponse.json({ success: false, error: 'Categoria inválida.' }, { status: 400 });
  const { error } = await createAdminClient().from('award_categories').delete().eq('id', id);
  if (error) return NextResponse.json({ success: false, error: dbErrorMessage(error) }, { status: 400 });
  return NextResponse.json({ success: true });
}
