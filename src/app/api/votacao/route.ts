import { NextRequest, NextResponse, connection } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { isSupabaseConfigured } from '@/lib/payments';
import { isUuid } from '@/lib/payments/service';
import { clientIp, rateLimit, tooManyRequests } from '@/lib/rate-limit';
import { isAwardCategoryOpen, type VotingState } from '@/lib/awards';
import type { AwardCategory, AwardNominee, CastVoteInput, CastVoteResult, PublicAwardCategory } from '@/types/database';

export interface VotingResponse {
  success: boolean;
  data?: {
    /** open = aceita voto; not_started = há categoria no prazo mas sem indicado; closed = prazo passou ou tudo pausado */
    state: VotingState;
    /** Categorias abertas a voto agora, com indicados ativos (nunca traz contagem) */
    categories: PublicAwardCategory[];
    /** Decididas na festa: só nome e descrição, para a lista informativa */
    live: Array<{ id: string; name: string; description: string | null }>;
    /** Último encerramento entre as categorias online no prazo (null = sem data) */
    closesAt: string | null;
  };
  error?: string;
}

// Votação: generoso por IP (o salão inteiro sai pelo mesmo NAT) e apertado por telefone
const IP_ATTEMPTS = 60;
const PHONE_ATTEMPTS = 5;
const WINDOW_MS = 15 * 60 * 1000;
const MAX_BALLOT = 30;
const MAX_NAME = 120;
const MAX_EMAIL = 160;

type CategoryRow = AwardCategory & { award_nominees: AwardNominee[] };

// Rota pública: o que está em votação. Resultado/contagem NUNCA sai por aqui.
export async function GET() {
  // Sempre em tempo de requisição: a janela de votação fecha por data
  await connection();

  if (!isSupabaseConfigured()) {
    return NextResponse.json<VotingResponse>({ success: false, error: 'Votação indisponível no momento.' }, { status: 500 });
  }

  try {
    const { data, error } = await createAdminClient()
      .from('award_categories')
      .select('*, award_nominees(*)')
      .eq('is_active', true)
      .order('sort_order', { ascending: true })
      .order('sort_order', { referencedTable: 'award_nominees', ascending: true })
      .returns<CategoryRow[]>();
    if (error) throw new Error(error.message);

    const now = Date.now();
    const rows = data ?? [];
    const inWindow = rows.filter((c) => isAwardCategoryOpen(c, now));
    const categories: PublicAwardCategory[] = inWindow
      .map((c) => ({
        id: c.id,
        slug: c.slug,
        name: c.name,
        description: c.description,
        group_label: c.group_label,
        voting_closes_at: c.voting_closes_at,
        nominees: c.award_nominees.filter((n) => n.is_active).map((n) => ({ id: n.id, name: n.name, subtitle: n.subtitle, image_url: n.image_url })),
      }))
      // Categoria sem indicado ainda não está pronta para voto
      .filter((c) => c.nominees.length > 0);
    const live = rows.filter((c) => c.kind === 'live').map((c) => ({ id: c.id, name: c.name, description: c.description }));
    const closesAt = inWindow.reduce<string | null>(
      (max, c) => (c.voting_closes_at && (!max || Date.parse(c.voting_closes_at) > Date.parse(max)) ? c.voting_closes_at : max),
      null
    );
    const state: VotingState = categories.length > 0 ? 'open' : inWindow.length > 0 ? 'not_started' : 'closed';

    return NextResponse.json<VotingResponse>({ success: true, data: { state, categories, live, closesAt } });
  } catch (err) {
    console.error('[VOTAÇÃO] Erro ao listar categorias:', err);
    return NextResponse.json<VotingResponse>({ success: false, error: 'Erro ao carregar a votação. Tente novamente.' }, { status: 500 });
  }
}

function parseBallot(body: Partial<CastVoteInput>) {
  const errors: string[] = [];
  const voterName = typeof body.voterName === 'string' ? body.voterName.trim() : '';
  const phone = typeof body.phone === 'string' ? body.phone.replace(/\D/g, '') : '';
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';

  if (voterName.length < 3 || voterName.length > MAX_NAME) errors.push('Informe seu nome completo.');
  if (phone.length < 10 || phone.length > 11) errors.push('Informe um WhatsApp válido com DDD.');
  if (email.length > MAX_EMAIL || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push('Informe um e-mail válido.');

  // Uma escolha por categoria (a última vence); ids precisam ser UUID
  const byCategory = new Map<string, string>();
  if (Array.isArray(body.votes)) {
    for (const v of body.votes.slice(0, MAX_BALLOT)) {
      if (v && typeof v === 'object' && isUuid(String(v.categoryId)) && isUuid(String(v.nomineeId))) byCategory.set(v.categoryId, v.nomineeId);
    }
  }
  const votes = [...byCategory].map(([categoryId, nomineeId]) => ({ categoryId, nomineeId }));
  if (!votes.length) errors.push('Escolha pelo menos um indicado.');

  return { voterName, phone, email, votes, errors };
}

// Registra a cédula: um voto por WhatsApp por categoria (cast_vote decide, de forma atômica)
export async function POST(req: NextRequest) {
  if (!isSupabaseConfigured()) {
    return NextResponse.json({ success: false, error: 'Votação indisponível no momento.' }, { status: 500 });
  }

  const ipLimit = rateLimit(`vote:${clientIp(req)}`, IP_ATTEMPTS, WINDOW_MS);
  if (!ipLimit.allowed) return tooManyRequests(ipLimit);

  try {
    const ballot = parseBallot((await req.json()) as Partial<CastVoteInput>);
    if (ballot.errors.length) {
      return NextResponse.json({ success: false, status: 'invalid', error: ballot.errors.join(' ') }, { status: 400 });
    }

    const phoneLimit = rateLimit(`vote-phone:${ballot.phone}`, PHONE_ATTEMPTS, WINDOW_MS);
    if (!phoneLimit.allowed) return tooManyRequests(phoneLimit, 'Este WhatsApp já tentou votar várias vezes. Aguarde 15 minutos.');

    const { data, error } = await createAdminClient().rpc('cast_vote', {
      p_voter_name: ballot.voterName,
      p_voter_phone: ballot.phone,
      p_voter_email: ballot.email,
      p_votes: ballot.votes,
      p_ip: clientIp(req),
    });

    if (error) {
      console.error('[VOTAÇÃO] Falha ao registrar voto:', error.message);
      return NextResponse.json({ success: false, error: 'Não foi possível registrar o voto. Tente novamente.' }, { status: 500 });
    }

    const result = data as CastVoteResult;
    return NextResponse.json(result, { status: result.success ? 200 : 409 });
  } catch (error) {
    console.error('[VOTAÇÃO] Erro inesperado:', error);
    return NextResponse.json({ success: false, error: 'Dados da votação inválidos.' }, { status: 400 });
  }
}
