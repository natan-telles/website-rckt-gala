'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { AlertCircle, ArrowLeft, ArrowRight, Check, CheckCircle2, Clock, Loader2, Lock, UserPlus } from 'lucide-react';
import type { VotingResponse } from '@/app/api/votacao/route';
import type { BallotVote, CastVoteResult, PublicAwardCategory, PublicAwardNominee } from '@/types/database';
import { AWARDS, BRAND } from '@/lib/event';
import { formatClosesAt } from '@/lib/awards';
import { RocketTrophyIcon } from './RocketTrophyIcon';
import { Button } from './ui/button';
import { Input } from './ui/input';

type Step = 'identify' | 'vote' | 'review' | 'done';
type VotingData = NonNullable<VotingResponse['data']>;

/**
 * Escolha numa categoria: indicado cadastrado, dupla (nomineeIds, do escolhido há mais tempo para o mais
 * recente; só em categoria com pick_count = 2) ou nome livre ("Outra pessoa")
 */
type Choice = { nomineeId: string } | { nomineeIds: string[] } | { writeIn: string; writeInInstagram: string };
type WriteInChoice = Extract<Choice, { writeIn: string }>;
type PairChoice = Extract<Choice, { nomineeIds: string[] }>;

const PAIR_SIZE = 2;

const MIN_WRITE_IN = 3;
const MAX_WRITE_IN = 80;
const EMPTY_WRITE_IN: WriteInChoice = { writeIn: '', writeInInstagram: '' };

// Mesma regra do servidor: @ opcional, só letras, números, ponto e sublinhado
const INSTAGRAM_RE = /^@?[a-zA-Z0-9._]{1,30}$/;
const isValidInstagram = (value: string) => value.trim() === '' || INSTAGRAM_RE.test(value.trim());

const isWriteIn = (c: Choice | undefined): c is WriteInChoice => !!c && 'writeIn' in c;
const isPair = (c: Choice | undefined): c is PairChoice => !!c && 'nomineeIds' in c;

// Conta como voto: categoria de dupla com as duas pessoas; senão indicado escolhido ou nome livre
// com tamanho mínimo e @ válido (ou vazio)
const isComplete = (category: PublicAwardCategory, c: Choice | undefined) => {
  if (!c) return false;
  if (category.pick_count === PAIR_SIZE) return isPair(c) && c.nomineeIds.length === PAIR_SIZE;
  if (isPair(c)) return false;
  return !isWriteIn(c) || (c.writeIn.trim().length >= MIN_WRITE_IN && isValidInstagram(c.writeInInstagram));
};

// Marca/desmarca uma pessoa da dupla; um terceiro toque substitui a escolhida há mais tempo
function togglePairMember(current: string[], id: string): string[] {
  if (current.includes(id)) return current.filter((x) => x !== id);
  return current.length < PAIR_SIZE ? [...current, id] : [...current.slice(1), id];
}

function toBallotVote(categoryId: string, c: Choice): BallotVote {
  if (isPair(c)) return { categoryId, nomineeIds: [c.nomineeIds[0], c.nomineeIds[1]] };
  if (!isWriteIn(c)) return { categoryId, nomineeId: c.nomineeId };
  return { categoryId, writeIn: c.writeIn.trim(), writeInInstagram: c.writeInInstagram.trim() || null };
}

interface VoterForm {
  name: string;
  phone: string;
  email: string;
  consent: boolean;
}

const EMPTY_FORM: VoterForm = { name: '', phone: '', email: '', consent: false };

function formatPhone(raw: string) {
  let value = raw.replace(/\D/g, '');
  if (value.length > 11) value = value.slice(0, 11);
  if (value.length > 6) return `(${value.slice(0, 2)}) ${value.slice(2, 7)}-${value.slice(7)}`;
  if (value.length > 2) return `(${value.slice(0, 2)}) ${value.slice(2)}`;
  if (value.length > 0) return `(${value}`;
  return value;
}

// Votação da premiação em quatro passos: quem vota → uma categoria por vez → resumo → confirmação.
// A cédula inteira vai de uma vez para /api/votacao (um voto por WhatsApp por categoria).
export function VotingFlow() {
  const [data, setData] = useState<VotingData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/votacao', { cache: 'no-store' })
      .then((res) => res.json() as Promise<VotingResponse>)
      .then((json) => {
        if (json.success && json.data) setData(json.data);
        else setLoadError(json.error ?? 'Erro ao carregar a votação.');
      })
      .catch(() => setLoadError('Erro ao carregar a votação. Tente novamente.'));
  }, []);

  if (loadError) {
    return (
      <Shell>
        <div className="max-w-md mx-auto p-4 bg-[#3D0A10]/60 border border-[#B3121F]/60 text-xs flex gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{loadError}</span>
        </div>
      </Shell>
    );
  }
  if (!data) return <Loader2 className="w-6 h-6 animate-spin text-[#C9A45C]" />;
  if (data.state !== 'open') return <ClosedScreen data={data} />;

  return <Ballot data={data} />;
}

// Prazo vindo do banco; a data fixa do event.ts é só o fallback
function closesLabel(closesAt: string | null) {
  return closesAt ? formatClosesAt(closesAt) : AWARDS.closesLabel;
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="w-full max-w-2xl">
      <div className="flex items-center justify-center gap-3 mb-8">
        <RocketTrophyIcon className="w-5 h-8" color="#C9A45C" />
        <span className="font-label text-[9px] text-[#C9A45C]">{BRAND.title} · {AWARDS.title}</span>
      </div>
      {children}
      <Link href="/" className="block text-center mt-8 font-label text-[8px] text-[#7A6F66] hover:text-[#F3ECE2]">
        ← Voltar ao site
      </Link>
    </div>
  );
}

// Encerrada (prazo passou / tudo pausado) ou "Em breve" (no prazo, mas ainda sem indicados)
function ClosedScreen({ data }: { data: VotingData }) {
  const notStarted = data.state === 'not_started';
  return (
    <Shell>
      <div className="text-center">
        {notStarted ? <Clock className="w-8 h-8 text-[#C9A45C] mx-auto mb-4" /> : <Lock className="w-8 h-8 text-[#C9A45C] mx-auto mb-4" />}
        <h1 className="font-display text-2xl sm:text-3xl">{notStarted ? AWARDS.notStartedTitle : AWARDS.closedTitle}</h1>
        <p className="text-xs text-[#B8ADA0] mt-5 leading-loose max-w-md mx-auto font-light">
          {notStarted ? AWARDS.notStartedMessage : AWARDS.closedMessage} {AWARDS.reveal}
        </p>
        {notStarted && data.closesAt && <span className="font-label text-[8px] text-[#C9A45C] block mt-4">Votação até {formatClosesAt(data.closesAt)}</span>}
      </div>
      <LiveCategories live={data.live} />
    </Shell>
  );
}

function LiveCategories({ live }: { live: VotingData['live'] }) {
  if (!live.length) return null;
  return (
    <section className="mt-10 gala-frame--thin bg-[#0E0B0C] p-5">
      <span className="font-label text-[8px] text-[#C9A45C] block">{AWARDS.liveLabel}</span>
      <p className="text-[10px] text-[#7A6F66] mt-1 mb-4">{AWARDS.liveDescription}</p>
      <ul className="space-y-3">
        {live.map((c) => (
          <li key={c.id}>
            <span className="font-display text-sm block leading-tight">{c.name}</span>
            {c.description && <span className="text-[10px] text-[#B8ADA0] block mt-0.5">{c.description}</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Ballot({ data }: { data: VotingData }) {
  const { categories } = data;
  const [step, setStep] = useState<Step>('identify');
  const [form, setForm] = useState<VoterForm>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [result, setResult] = useState<CastVoteResult | null>(null);

  const current = categories[index];
  // Ao trocar de categoria (ou de etapa) volta ao topo para o título aparecer sem rolar à mão
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [index, step]);
  const chosen = categories.filter((c) => isComplete(c, choices[c.id]));
  const chosenCount = chosen.length;

  const startVoting = (e: React.FormEvent) => {
    e.preventDefault();
    const phone = form.phone.replace(/\D/g, '');
    if (form.name.trim().length < 3) return setFormError('Informe seu nome completo.');
    if (phone.length < 10) return setFormError('Informe um WhatsApp válido com DDD.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) return setFormError('Informe um e-mail válido.');
    if (!form.consent) return setFormError('Confirme o uso dos dados para votar.');
    setFormError(null);
    setStep('vote');
  };

  const choose = (choice: Choice) => setChoices({ ...choices, [current.id]: choice });
  const skip = () => {
    const next = { ...choices };
    delete next[current.id];
    setChoices(next);
    goNext();
  };
  const goNext = () => (index + 1 < categories.length ? setIndex(index + 1) : setStep('review'));
  const goBack = () => (index > 0 ? setIndex(index - 1) : setStep('identify'));

  const submit = async () => {
    setSubmitting(true);
    setSubmitError(null);
    try {
      const res = await fetch('/api/votacao', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          voterName: form.name.trim(),
          phone: form.phone.replace(/\D/g, ''),
          email: form.email.trim(),
          votes: chosen.map((c) => toBallotVote(c.id, choices[c.id])),
        }),
      });
      const json = (await res.json()) as CastVoteResult & { error?: string };
      // 409 'rejected' (votação fechou no meio) ainda é um resultado; 400/429/500 são erro
      if (!res.ok && json.status !== 'rejected') throw new Error(json.error || 'Não foi possível registrar o voto.');
      setResult(json);
      setStep('done');
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Não foi possível registrar o voto.');
    } finally {
      setSubmitting(false);
    }
  };

  if (step === 'done' && result) return <DoneScreen result={result} live={data.live} />;

  if (step === 'identify') {
    return (
      <Shell>
        <div className="text-center mb-8">
          <h1 className="font-display text-2xl sm:text-3xl">{AWARDS.heading}</h1>
          <p className="text-xs text-[#B8ADA0] mt-4 leading-loose max-w-md mx-auto font-light">{AWARDS.subheading}</p>
          <span className="font-label text-[8px] text-[#C9A45C] block mt-4">Votação aberta até {closesLabel(data.closesAt)}</span>
        </div>

        <form onSubmit={startVoting} className="gala-frame bg-[#160F10] p-6 space-y-3 text-xs">
          <p className="text-[10px] text-[#B8ADA0] leading-relaxed mb-4">{AWARDS.instructions}</p>
          {formError && <div className="p-3 bg-[#3D0A10]/60 border border-[#B3121F]/60 text-xs">{formError}</div>}
          <Input type="text" required autoComplete="name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Seu nome completo" />
          <Input type="tel" required autoComplete="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: formatPhone(e.target.value) })} placeholder="WhatsApp: (12) 99999-9999" />
          <Input type="email" required autoComplete="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="seu@email.com" />
          <label className="flex items-start gap-2 text-[10px] text-[#B8ADA0] leading-relaxed cursor-pointer pt-1">
            <input type="checkbox" checked={form.consent} onChange={(e) => setForm({ ...form, consent: e.target.checked })} className="mt-0.5" />
            <span>{AWARDS.consent}</span>
          </label>
          <Button type="submit" variant="carpet" className="w-full mt-2">
            <span>Começar a votar</span>
            <ArrowRight />
          </Button>
        </form>

        <LiveCategories live={data.live} />
      </Shell>
    );
  }

  if (step === 'review') {
    return (
      <Shell>
        <div className="text-center mb-6">
          <h1 className="font-display text-2xl">Confira seus votos</h1>
          <p className="text-xs text-[#B8ADA0] mt-3 leading-loose font-light">{AWARDS.reviewWarning} {chosenCount === 0 ? AWARDS.noChoice : ''}</p>
        </div>
        <ul className="space-y-2">
          {categories.map((c, i) => {
            const label = choiceLabel(c, choices[c.id]);
            return (
              <li key={c.id} className="gala-frame--thin bg-[#0E0B0C] p-4 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <span className="font-label text-[7px] text-[#7A6F66] block">{c.name}</span>
                  <span className={`text-sm block truncate ${label ? 'text-[#F3ECE2]' : 'text-[#7A6F66] italic'}`}>{label ?? 'Sem voto'}</span>
                </div>
                <button type="button" onClick={() => { setIndex(i); setStep('vote'); }} className="font-label text-[8px] text-[#C9A45C] hover:text-[#F3ECE2] shrink-0">
                  Alterar
                </button>
              </li>
            );
          })}
        </ul>
        {submitError && <div className="mt-4 p-3 bg-[#3D0A10]/60 border border-[#B3121F]/60 text-xs">{submitError}</div>}
        <div className="mt-6 flex flex-col sm:flex-row gap-3">
          <Button type="button" variant="outline" onClick={() => { setIndex(categories.length - 1); setStep('vote'); }} className="sm:flex-1">
            <ArrowLeft />
            <span>Voltar</span>
          </Button>
          <Button type="button" variant="carpet" disabled={submitting || chosenCount === 0} onClick={() => void submit()} className="sm:flex-1">
            {submitting ? <Loader2 className="animate-spin" /> : <Check />}
            <span>{submitting ? 'Enviando...' : `Confirmar ${chosenCount} ${chosenCount === 1 ? 'voto' : 'votos'}`}</span>
          </Button>
        </div>
      </Shell>
    );
  }

  return (
    <Shell>
      <CategoryStep category={current} position={index + 1} total={categories.length} chosen={choices[current.id]} onChoose={choose} />
      <div className="mt-6 flex items-center justify-between gap-3">
        <Button type="button" variant="ghost" size="sm" onClick={goBack} className="border border-[#2A1A1C] hover:border-[#C9A45C]">
          <ArrowLeft />
          <span>Anterior</span>
        </Button>
        <button type="button" onClick={skip} className="font-label text-[8px] text-[#7A6F66] hover:text-[#F3ECE2]">
          Pular
        </button>
        <Button type="button" variant="gold" size="sm" disabled={!isComplete(current, choices[current.id])} onClick={goNext}>
          <span>{index + 1 < categories.length ? 'Próxima' : 'Revisar'}</span>
          <ArrowRight />
        </Button>
      </div>
    </Shell>
  );
}

// Texto da revisão: nome do indicado, ou o nome digitado marcado como "outra pessoa"; null = sem voto
function choiceLabel(category: PublicAwardCategory, choice: Choice | undefined) {
  if (!choice || !isComplete(category, choice)) return null;
  if (isPair(choice)) {
    const names = choice.nomineeIds.map((id) => category.nominees.find((n) => n.id === id)?.name);
    return names.every(Boolean) ? names.join(AWARDS.pairJoin) : null;
  }
  if (isWriteIn(choice)) return `${choice.writeIn.trim()} · ${AWARDS.writeInTag}`;
  return category.nominees.find((n) => n.id === choice.nomineeId)?.name ?? null;
}

function CategoryStep({ category, position, total, chosen, onChoose }: { category: PublicAwardCategory; position: number; total: number; chosen: Choice | undefined; onChoose: (choice: Choice) => void }) {
  const writeIn = isWriteIn(chosen) ? chosen : null;
  const isPairCategory = category.pick_count === PAIR_SIZE;
  const pairIds = isPair(chosen) ? chosen.nomineeIds : [];
  return (
    <section>
      <div className="text-center mb-6">
        <span className="font-label text-[8px] text-[#7A6F66] block">
          {position} / {total}
          {category.group_label ? ` · ${category.group_label}` : ''}
        </span>
        <h2 className="font-display text-2xl mt-2">{category.name}</h2>
        {category.description && <p className="text-xs text-[#B8ADA0] mt-3 leading-loose max-w-md mx-auto font-light">{category.description}</p>}
      </div>
      {isPairCategory && (
        // Contador fixo no topo para continuar visível ao rolar a lista no celular
        <div className="sticky top-0 z-10 -mx-1 px-1 py-2 mb-3 bg-[#0E0B0C]/95 backdrop-blur-sm text-center border-b border-[#2A1A1C]" aria-live="polite">
          <span className="font-label text-[8px] text-[#C9A45C] block">{AWARDS.pairCounter(pairIds.length)}</span>
          <span className="text-[10px] text-[#B8ADA0] block mt-0.5">{AWARDS.pairHint}</span>
        </div>
      )}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        {category.nominees.map((n) =>
          isPairCategory ? (
            <NomineeCard key={n.id} nominee={n} selected={pairIds.includes(n.id)} onSelect={() => onChoose({ nomineeIds: togglePairMember(pairIds, n.id) })} />
          ) : (
            <NomineeCard key={n.id} nominee={n} selected={!!chosen && !isWriteIn(chosen) && !isPair(chosen) && chosen.nomineeId === n.id} onSelect={() => onChoose({ nomineeId: n.id })} />
          )
        )}
        {category.allow_write_in && !isPairCategory && <WriteInCard selected={!!writeIn} onSelect={() => onChoose(writeIn ?? EMPTY_WRITE_IN)} />}
      </div>
      {writeIn && (
        <div className="mt-4 gala-frame--thin bg-[#0E0B0C] p-4 space-y-2">
          <Input
            type="text"
            autoFocus
            maxLength={MAX_WRITE_IN}
            autoComplete="off"
            value={writeIn.writeIn}
            onChange={(e) => onChoose({ ...writeIn, writeIn: e.target.value })}
            placeholder={AWARDS.writeInNamePlaceholder}
            aria-label={AWARDS.writeInNamePlaceholder}
          />
          <Input
            type="text"
            maxLength={31}
            autoComplete="off"
            autoCapitalize="none"
            value={writeIn.writeInInstagram}
            onChange={(e) => onChoose({ ...writeIn, writeInInstagram: e.target.value })}
            placeholder={AWARDS.writeInInstagramPlaceholder}
            aria-label={AWARDS.writeInInstagramPlaceholder}
            aria-invalid={!isValidInstagram(writeIn.writeInInstagram)}
          />
          {!isValidInstagram(writeIn.writeInInstagram) && (
            <p className="text-[10px] text-red-300">@ inválido: só letras, números, ponto e sublinhado.</p>
          )}
        </div>
      )}
    </section>
  );
}

// "Outra pessoa": mesmo visual do NomineeCard, abre os campos de nome livre
function WriteInCard({ selected, onSelect }: { selected: boolean; onSelect: () => void }) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={`gala-frame--thin p-4 text-center transition-all hover:-translate-y-0.5 ${selected ? 'bg-[#2A1A1C] ring-1 ring-[#C9A45C]' : 'bg-[#0E0B0C] hover:bg-[#1A1113]'}`}
    >
      <div className="w-16 h-16 mx-auto mb-3 rounded-full bg-[#160F10] border border-dashed border-[#C9A45C]/50 flex items-center justify-center">
        <UserPlus className="w-6 h-6 text-[#C9A45C]" />
      </div>
      <span className="font-display text-sm block leading-tight normal-case tracking-normal">{AWARDS.writeInLabel}</span>
      <span className="text-[10px] text-[#B8ADA0] block mt-1">{AWARDS.writeInHint}</span>
      {selected && <CheckCircle2 className="w-4 h-4 text-[#C9A45C] mx-auto mt-2" />}
    </button>
  );
}

function NomineeCard({ nominee, selected, onSelect }: { nominee: PublicAwardNominee; selected: boolean; onSelect: () => void }) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={`gala-frame--thin p-4 text-center transition-all hover:-translate-y-0.5 ${selected ? 'bg-[#2A1A1C] ring-1 ring-[#C9A45C]' : 'bg-[#0E0B0C] hover:bg-[#1A1113]'}`}
    >
      <div className="w-16 h-16 mx-auto mb-3 rounded-full overflow-hidden bg-[#160F10] border border-[#C9A45C]/50 flex items-center justify-center">
        {nominee.image_url ? (
          // eslint-disable-next-line @next/next/no-img-element -- foto por URL livre (public/img ou link externo)
          <img src={nominee.image_url} alt="" referrerPolicy="no-referrer" className="w-full h-full object-cover" />
        ) : (
          <span className="font-display text-xl text-[#C9A45C]">{nominee.name.trim().charAt(0).toUpperCase()}</span>
        )}
      </div>
      <span className="font-display text-sm block leading-tight normal-case tracking-normal">{nominee.name}</span>
      {nominee.subtitle && <span className="text-[10px] text-[#B8ADA0] block mt-1">{nominee.subtitle}</span>}
      {selected && <CheckCircle2 className="w-4 h-4 text-[#C9A45C] mx-auto mt-2" />}
    </button>
  );
}

function DoneScreen({ result, live }: { result: CastVoteResult; live: VotingData['live'] }) {
  const recorded = result.recorded?.length ?? 0;
  const already = result.already_voted?.length ?? 0;
  const rejected = result.rejected?.length ?? 0;
  const ok = result.status === 'recorded';

  return (
    <Shell>
      <div className="text-center">
        {ok ? <CheckCircle2 className="w-8 h-8 text-[#C9A45C] mx-auto mb-4" /> : <AlertCircle className="w-8 h-8 text-[#C9A45C] mx-auto mb-4" />}
        <h1 className="font-display text-2xl sm:text-3xl">{ok ? 'Voto registrado' : result.status === 'already_voted' ? 'Você já votou' : AWARDS.closedTitle}</h1>
        <p className="font-script text-3xl text-[#C9A45C] mt-3">{ok ? AWARDS.thanks : AWARDS.closingLine}</p>
        <p className="text-xs text-[#B8ADA0] mt-5 leading-loose max-w-md mx-auto font-light">
          {ok && `${recorded} ${recorded === 1 ? 'voto registrado' : 'votos registrados'}. `}
          {already > 0 && `${AWARDS.alreadyVoted} (${already} ${already === 1 ? 'categoria' : 'categorias'}). `}
          {rejected > 0 && `${AWARDS.rejectedNote(rejected)} `}
          {result.status === 'rejected' && `${result.error ?? AWARDS.closedMessage} `}
          {AWARDS.reveal}
        </p>
      </div>
      <LiveCategories live={live} />
    </Shell>
  );
}
