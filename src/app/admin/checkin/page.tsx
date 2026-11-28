'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, CheckCircle2, CircleAlert, Keyboard, ScanLine, Users, X } from 'lucide-react';
import { BrowserQRCodeReader, type IScannerControls } from '@zxing/browser';
import { AdminShell } from '@/components/AdminShell';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { adminFetch } from '@/lib/admin-session';
import { EVENT_LABELS } from '@/lib/event';
import { TICKET_KINDS } from '@/lib/tickets/kinds';
import type { CheckinResult } from '@/app/api/admin/checkin/route';
import type { EventKey } from '@/types/database';

type CheckinStats = {
  event: EventKey;
  total: number;
  checkedIn: number;
  remaining: number;
  courtesyTotal: number;
  courtesyIn: number;
  volunteerTotal: number;
  volunteerIn: number;
  last15min: number;
  at: string;
};

const EVENT_STORAGE_KEY = 'rocket_gala_checkin_event';

export default function CheckinPage() {
  return (
    <AdminShell tab="checkin" title="Portaria" subtitle="Validação de ingressos" allowCheckinRole>
      {({ password }) => <CheckinPanel password={password} />}
    </AdminShell>
  );
}

function CheckinPanel({ password }: { password: string }) {
  // Qual portaria está aberta: Rocket Day (05/12) ou Rocket Gala (18/12)
  const [event, setEvent] = useState<EventKey>('gala');
  const [stats, setStats] = useState<CheckinStats | null>(null);
  const [statsTick, setStatsTick] = useState(0);
  const [ticketCode, setTicketCode] = useState('');
  const [result, setResult] = useState<CheckinResult | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const scannerControlsRef = useRef<IScannerControls | null>(null);
  const scanConsumedRef = useRef(false);

  // Lembra a portaria escolhida (localStorage só existe no cliente; lê fora do render)
  useEffect(() => {
    const timer = setTimeout(() => {
      const saved = localStorage.getItem(EVENT_STORAGE_KEY);
      if (saved === 'day' || saved === 'gala') setEvent(saved);
    }, 0);
    return () => clearTimeout(timer);
  }, []);

  const chooseEvent = (next: EventKey) => {
    setEvent(next);
    setResult(null);
    localStorage.setItem(EVENT_STORAGE_KEY, next);
  };

  // Contador ao vivo: atualiza a cada 20 s e depois de cada check-in
  useEffect(() => {
    let cancelled = false;
    const load = () =>
      adminFetch<{ stats?: CheckinStats }>(password, `/api/admin/checkin?event=${event}`).then((json) => {
        if (!cancelled && json.success && json.stats) setStats(json.stats);
      });
    void load();
    const timer = setInterval(load, 20000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [password, event, statsTick]);

  const stopCamera = useCallback(() => {
    scannerControlsRef.current?.stop();
    scannerControlsRef.current = null;
    scanConsumedRef.current = false;
    setCameraActive(false);
  }, []);

  useEffect(() => stopCamera, [stopCamera]);

  const checkIn = useCallback(
    async (value: string) => {
      const normalized = value.trim();
      if (!normalized || submitting) return;
      setSubmitting(true);
      setResult(null);
      try {
        const res = await fetch('/api/admin/checkin', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-admin-password': password },
          body: JSON.stringify({ ticketCode: normalized, event }),
        });
        const data = (await res.json()) as CheckinResult;
        setResult(data);
        if (data.success) {
          setTicketCode('');
          setStatsTick((n) => n + 1);
        }
      } catch {
        setResult({ success: false, status: 'error', error: 'Não foi possível comunicar com o servidor.' });
      } finally {
        setSubmitting(false);
      }
    },
    [password, event, submitting]
  );

  const startCamera = async () => {
    setCameraError(null);
    setResult(null);
    scanConsumedRef.current = false;
    setCameraActive(true);
    try {
      if (!videoRef.current) throw new Error('Vídeo indisponível.');
      const reader = new BrowserQRCodeReader();
      scannerControlsRef.current = await reader.decodeFromConstraints(
        { video: { facingMode: { ideal: 'environment' } }, audio: false },
        videoRef.current,
        (scanResult, _scanError, controls) => {
          if (!scanResult || scanConsumedRef.current) return;
          scanConsumedRef.current = true;
          controls.stop();
          scannerControlsRef.current = null;
          setCameraActive(false);
          void checkIn(scanResult.getText());
        }
      );
    } catch (error) {
      console.error('[CHECK-IN] Falha ao abrir câmera:', error);
      setCameraError('Não foi possível acessar a câmera. Verifique a permissão e tente novamente.');
      stopCamera();
    }
  };

  const accepted = result?.success;
  const wasUsed = result?.status === 'already_checked_in';
  const wrongEvent = result?.status === 'wrong_event';

  return (
    <>
      {/* QUAL PORTARIA */}
      <section className="max-w-xl mx-auto mb-4 grid grid-cols-2 gap-2">
        {(['day', 'gala'] as EventKey[]).map((key) => (
          <button
            key={key}
            onClick={() => chooseEvent(key)}
            className={`p-4 text-left transition-colors rounded-xl [corner-shape:bevel] cursor-pointer ${event === key ? 'gala-frame bg-[#6B0F1A]/40' : 'gala-frame--thin bg-[#160F10]'}`}
          >
            <span className="font-label text-[7px] text-[#B8ADA0] block">Portaria de</span>
            <span className={`font-display text-lg block mt-1 ${event === key ? 'text-[#C9A45C]' : 'text-[#F3ECE2]'}`}>{EVENT_LABELS[key].name}</span>
            <span className="text-[10px] text-[#B8ADA0]">{EVENT_LABELS[key].date}</span>
          </button>
        ))}
      </section>

      {/* CONTADOR AO VIVO */}
      <section className="max-w-xl mx-auto mb-4 grid grid-cols-3 gap-2">
        <div className="col-span-3 sm:col-span-1 gala-frame bg-[#160F10] p-4">
          <span className="font-label text-[7px] text-[#B8ADA0] flex items-center gap-1"><Users className="w-3 h-3 text-[#C9A45C]" /> Na festa</span>
          <div className="font-display text-4xl text-[#C9A45C] mt-1">
            {stats ? stats.checkedIn : '—'}<span className="text-[#7A6F66] text-lg"> / {stats ? stats.total : '—'}</span>
          </div>
          <span className="text-[9px] text-[#7A6F66]">ingressos válidos p/ {EVENT_LABELS[event].name}</span>
        </div>
        <div className="gala-frame--thin bg-[#160F10] p-4">
          <span className="font-label text-[7px] text-[#B8ADA0]">Faltam</span>
          <div className="font-display text-3xl mt-1">{stats ? stats.remaining : '—'}</div>
        </div>
        <div className="gala-frame--thin bg-[#160F10] p-4">
          <span className="font-label text-[7px] text-[#B8ADA0]">Últimos 15 min</span>
          <div className="font-display text-3xl mt-1">{stats ? stats.last15min : '—'}</div>
        </div>
        <div className="gala-frame--thin bg-[#160F10] p-4">
          <span className="font-label text-[7px] text-[#B8ADA0]">Cortesias · Equipe</span>
          <div className="font-display text-xl mt-1">
            <span className="text-[#F3ECE2]">{stats ? `${stats.courtesyIn}/${stats.courtesyTotal}` : '—'}</span>
            <span className="text-[#7A6F66] text-base"> · </span>
            <span className="text-[#2DD4BF]">{stats ? `${stats.volunteerIn}/${stats.volunteerTotal}` : '—'}</span>
          </div>
        </div>
      </section>

      <section className="max-w-xl mx-auto gala-frame bg-[#160F10] p-5 md:p-8 shadow-2xl">
        <div className="text-center mb-6">
          <ScanLine className="w-10 h-10 mx-auto text-[#C9A45C] mb-3" />
          <h2 className="font-display text-2xl">Check-in · {EVENT_LABELS[event].name}</h2>
          <p className="text-xs text-[#B8ADA0] mt-2">Leia o QR Code do ingresso ou digite o código.</p>
        </div>

        <video ref={videoRef} muted playsInline className={`w-full aspect-square object-cover bg-black border border-[#C9A45C] mb-3 ${cameraActive ? '' : 'hidden'}`} />

        <div className="flex gap-2 mb-3">
          <Button variant="gold" size="lg" onClick={cameraActive ? stopCamera : startCamera} disabled={submitting} className="flex-1 gap-2">
            {cameraActive ? <X className="size-4" /> : <Camera className="size-4" />}
            {cameraActive ? 'Fechar câmera' : 'Ler QR Code'}
          </Button>
        </div>
        {cameraError && <p className="text-xs text-amber-300 mb-3">{cameraError}</p>}

        <form onSubmit={(e) => { e.preventDefault(); void checkIn(ticketCode); }} className="flex gap-2">
          <label className="sr-only" htmlFor="ticket-code">Código do ingresso</label>
          <Input id="ticket-code" value={ticketCode} onChange={(e) => setTicketCode(e.target.value.toUpperCase())} placeholder="EX.: RG-A1B2C3D4" autoComplete="off" autoFocus className="uppercase" />
          <Button type="submit" variant="outline" size="sm" disabled={submitting || !ticketCode.trim()} className="gap-2 shrink-0"><Keyboard className="size-4" /> Validar</Button>
        </form>

        {result && (
          <div className={`mt-5 border rounded-xl [corner-shape:bevel] p-5 text-center ${accepted ? 'border-emerald-500 bg-emerald-950/30' : wasUsed || wrongEvent ? 'border-amber-500 bg-amber-950/30' : 'border-red-500 bg-red-950/30'}`}>
            {accepted ? <CheckCircle2 className="w-10 h-10 text-emerald-400 mx-auto mb-2" /> : <CircleAlert className={`w-10 h-10 mx-auto mb-2 ${wasUsed || wrongEvent ? 'text-amber-400' : 'text-red-400'}`} />}
            <p className="font-display text-xl">{accepted ? 'Entrada liberada' : wasUsed ? 'Ingresso já utilizado' : wrongEvent ? 'Ingresso de outro evento' : 'Entrada não liberada'}</p>
            {result.name && <p className="font-display text-base normal-case tracking-normal mt-2">{result.name}</p>}
            {result.kind && result.kind !== 'paid' && (
              <span className="inline-block mt-2 px-2 py-0.5 font-label text-[8px]" style={{ background: TICKET_KINDS[result.kind].color, color: TICKET_KINDS[result.kind].textOnColor }}>
                {TICKET_KINDS[result.kind].short}
              </span>
            )}
            {result.ticket_code && <p className="text-xs text-[#B8ADA0] mt-1">{result.ticket_code}{result.buyer_name && result.buyer_name !== result.name ? ` · compra de ${result.buyer_name}` : ''}</p>}
            <p className="text-xs text-[#F3ECE2]/80 mt-3">{accepted ? 'Check-in registrado.' : result.error || 'Não foi possível validar este ingresso.'}</p>
            {result.checkin_at && <p className="text-[10px] text-[#7A6F66] mt-2">{new Date(result.checkin_at).toLocaleString('pt-BR')}</p>}
          </div>
        )}
      </section>
    </>
  );
}
