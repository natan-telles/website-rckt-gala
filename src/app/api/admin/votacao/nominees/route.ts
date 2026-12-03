import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { isSupabaseConfigured } from '@/lib/payments';
import { checkAdminAuth } from '@/lib/admin-auth';
import { isUuid } from '@/lib/payments/service';

interface NomineeInput {
  category_id?: unknown;
  name?: unknown;
  subtitle?: unknown;
  image_url?: unknown;
  sort_order?: unknown;
  is_active?: unknown;
}

// Valida e normaliza os campos enviados pelo painel (partial = edição)
function parseInput(body: NomineeInput, partial: boolean) {
  const updates: Record<string, string | number | boolean | null> = {};
  const errors: string[] = [];
  const has = (key: keyof NomineeInput) => body[key] !== undefined;
  const optionalText = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

  if (!partial) {
    if (typeof body.category_id !== 'string' || !isUuid(body.category_id)) errors.push('Categoria inválida.');
    else updates.category_id = body.category_id;
  }
  if (!partial || has('name')) {
    if (typeof body.name !== 'string' || !body.name.trim()) errors.push('Nome é obrigatório.');
    else updates.name = body.name.trim();
  }
  if (has('subtitle')) updates.subtitle = optionalText(body.subtitle);
  if (has('image_url')) {
    const url = optionalText(body.image_url);
    // Só https (sem conteúdo misto) ou caminho do próprio site (não "//outro-host")
    if (url && !/^(https:\/\/|\/(?!\/))/.test(url)) errors.push('Foto deve ser um link https ou um caminho começando com /.');
    else updates.image_url = url;
  }
  if (has('sort_order')) {
    if (typeof body.sort_order !== 'number' || !Number.isInteger(body.sort_order)) errors.push('Ordem deve ser um número inteiro.');
    else updates.sort_order = body.sort_order;
  }
  if (has('is_active')) {
    if (typeof body.is_active !== 'boolean') errors.push('Status inválido.');
    else updates.is_active = body.is_active;
  }

  return { updates, errors };
}

function dbErrorMessage(error: { code?: string; message: string }) {
  if (error.code === '23503') return 'Este indicado já tem votos e não pode ser excluído. Desative-o.';
  return error.message;
}

export async function POST(req: NextRequest) {
  if (!checkAdminAuth(req)) return NextResponse.json({ success: false, error: 'Não autorizado' }, { status: 401 });
  if (!isSupabaseConfigured()) return NextResponse.json({ success: false, error: 'Supabase não está configurado.' }, { status: 500 });

  try {
    const { updates, errors } = parseInput((await req.json()) as NomineeInput, false);
    if (errors.length) return NextResponse.json({ success: false, error: errors.join(' ') }, { status: 400 });
    const { data, error } = await createAdminClient().from('award_nominees').insert(updates).select('*').single();
    if (error) return NextResponse.json({ success: false, error: dbErrorMessage(error) }, { status: 400 });
    return NextResponse.json({ success: true, data });
  } catch (err) {
    return NextResponse.json({ success: false, error: err instanceof Error ? err.message : 'Erro ao criar' }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  if (!checkAdminAuth(req)) return NextResponse.json({ success: false, error: 'Não autorizado' }, { status: 401 });
  if (!isSupabaseConfigured()) return NextResponse.json({ success: false, error: 'Supabase não está configurado.' }, { status: 500 });

  try {
    const { id, ...rest } = (await req.json()) as NomineeInput & { id?: string };
    if (!id || !isUuid(id)) return NextResponse.json({ success: false, error: 'Indicado inválido.' }, { status: 400 });
    const { updates, errors } = parseInput(rest, true);
    if (errors.length) return NextResponse.json({ success: false, error: errors.join(' ') }, { status: 400 });
    if (!Object.keys(updates).length) return NextResponse.json({ success: false, error: 'Nada para atualizar.' }, { status: 400 });
    const { data, error } = await createAdminClient().from('award_nominees').update(updates).eq('id', id).select('*').single();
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
  if (!isUuid(id)) return NextResponse.json({ success: false, error: 'Indicado inválido.' }, { status: 400 });
  const { error } = await createAdminClient().from('award_nominees').delete().eq('id', id);
  if (error) return NextResponse.json({ success: false, error: dbErrorMessage(error) }, { status: 400 });
  return NextResponse.json({ success: true });
}
