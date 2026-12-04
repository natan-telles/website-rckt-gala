import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { isSupabaseConfigured } from '@/lib/payments';
import { checkAdminAuth } from '@/lib/admin-auth';
import { isUuid } from '@/lib/payments/service';
import type { PromoteWriteInResult } from '@/types/database';

interface PromoteInput {
  categoryId?: unknown;
  /** Chave normalizada do nome livre (write_in_key), como veio da apuração */
  key?: unknown;
  name?: unknown;
  subtitle?: unknown;
}

const MAX_NAME = 120;

// Promove um nome livre a indicado e move os votos dele (award_promote_write_in). Só o admin.
export async function POST(req: NextRequest) {
  if (!checkAdminAuth(req)) return NextResponse.json({ success: false, error: 'Não autorizado' }, { status: 401 });
  if (!isSupabaseConfigured()) return NextResponse.json({ success: false, error: 'Supabase não está configurado.' }, { status: 500 });

  try {
    const body = (await req.json()) as PromoteInput;
    const categoryId = typeof body.categoryId === 'string' ? body.categoryId : '';
    const key = typeof body.key === 'string' ? body.key.trim() : '';
    const name = typeof body.name === 'string' ? body.name.replace(/\s+/g, ' ').trim() : '';
    const subtitle = typeof body.subtitle === 'string' && body.subtitle.trim() ? body.subtitle.trim() : null;

    if (!isUuid(categoryId)) return NextResponse.json({ success: false, error: 'Categoria inválida.' }, { status: 400 });
    if (!key) return NextResponse.json({ success: false, error: 'Nome livre inválido.' }, { status: 400 });
    if (!name || name.length > MAX_NAME) return NextResponse.json({ success: false, error: `Nome do indicado é obrigatório (até ${MAX_NAME} caracteres).` }, { status: 400 });

    const { data, error } = await createAdminClient().rpc('award_promote_write_in', {
      p_category_id: categoryId,
      p_normalized_name: key,
      p_name: name,
      p_subtitle: subtitle,
    });
    if (error) {
      const hint = /award_promote_write_in/.test(error.message) ? ' Rode a migração supabase/migrations/2026-12-04-voto-nome-livre.rckt_gala.sql.' : '';
      return NextResponse.json({ success: false, error: error.message + hint }, { status: 500 });
    }

    const result = data as PromoteWriteInResult;
    return NextResponse.json(result, { status: result.success ? 200 : 400 });
  } catch (err) {
    return NextResponse.json({ success: false, error: err instanceof Error ? err.message : 'Erro ao promover' }, { status: 500 });
  }
}
