import { NextRequest, NextResponse, connection } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { isSupabaseConfigured } from '@/lib/payments';
import { isUuid } from '@/lib/payments/service';
import { clientIp, rateLimit, tooManyRequests } from '@/lib/rate-limit';
import { isAwardCategoryOpen, type VotingState } from '@/lib/awards';
import type { AwardCategory, AwardNominee, BallotVote, CastVoteInput, CastVoteResult, PublicAwardCategory } from '@/types/database';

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
// Nome livre ("Outra pessoa"): mesmos limites do CHECK em award_votes
const MIN_WRITE_IN = 3;
const MAX_WRITE_IN = 80;
const INSTAGRAM_RE = /^[a-z0-9._]{1,30}$/;
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f-\u009f]/;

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
        allow_write_in: c.allow_write_in,
        pick_count: c.pick_count,
        nominees: c.award_nominees.filter((n) => n.is_active).map((n) => ({ id: n.id, name: n.name, subtitle: n.subtitle, image_url: n.image_url })),
      }))
      // Categoria sem indicado ainda não está pronta para voto
      .filter((c) => c.nominees.length >= (c.pick_count ?? 1));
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

  // Uma escolha por categoria (a última vence): indicado (UUID) ou nome livre válido
  const byCategory = new Map<string, BallotVote>();
  if (Array.isArray(body.votes)) {
    for (const v of body.votes.slice(0, MAX_BALLOT)) {
      const vote = parseVote(v);
      if (vote === 'bad_instagram') {
        errors.push('@ do Instagram inválido: use só letras, números, ponto e sublinhado.');
      } else if (vote === 'same_nominee') {
        errors.push('Escolha duas pessoas diferentes para formar a dupla.');
      } else if (vote) {
        byCategory.set(vote.categoryId, vote);
      }
    }
  }
  const votes = [...byCategory.values()];
  if (!votes.length) errors.push('Escolha pelo menos um indicado.');

  return { voterName, phone, email, votes, errors };
}

// Item da cédula normalizado para o cast_vote; null = item inválido (descartado em silêncio, como antes).
// 'bad_instagram' = nome livre válido com @ digitado errado: vira erro, nunca perde o voto em silêncio.
// 'same_nominee' = dupla com o mesmo indicado duas vezes: também vira erro.
function parseVote(v: unknown): BallotVote | null | 'bad_instagram' | 'same_nominee' {
  if (!v || typeof v !== 'object') return null;
  const { categoryId, nomineeId, nomineeIds, writeIn, writeInInstagram } = v as Partial<BallotVote>;
  if (!isUuid(String(categoryId))) return null;
  if (nomineeIds !== undefined) {
    if (!Array.isArray(nomineeIds) || nomineeIds.length !== 2 || !nomineeIds.every((id) => typeof id === 'string' && isUuid(id))) return null;
    // A dupla precisa de duas pessoas diferentes (a conferência definitiva da categoria é do cast_vote)
    if (nomineeIds[0].toLowerCase() === nomineeIds[1].toLowerCase()) return 'same_nominee';
    return { categoryId: categoryId as string, nomineeIds: [nomineeIds[0], nomineeIds[1]] };
  }
  if (nomineeId !== undefined) return isUuid(String(nomineeId)) ? { categoryId: categoryId as string, nomineeId } : null;

  const name = parseWriteIn(writeIn);
  if (!name) return null;
  const instagram = parseInstagram(writeInInstagram);
  if (instagram === undefined) return 'bad_instagram';
  return { categoryId: categoryId as string, writeIn: name, writeInInstagram: instagram };
}

// Nome livre: espaços colapsados, 3 a 80 caracteres (code points, como o char_length do banco), sem controle
function parseWriteIn(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const name = raw.replace(/\s+/g, ' ').trim();
  const length = [...name].length;
  if (length < MIN_WRITE_IN || length > MAX_WRITE_IN || CONTROL_CHARS_RE.test(name)) return null;
  return name;
}

// @ opcional: sem o @, minúsculo. null = não informado; undefined = inválido
function parseInstagram(raw: unknown): string | null | undefined {
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw !== 'string') return undefined;
  const handle = raw.trim().replace(/^@/, '').toLowerCase();
  if (!handle) return null;
  return INSTAGRAM_RE.test(handle) ? handle : undefined;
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
