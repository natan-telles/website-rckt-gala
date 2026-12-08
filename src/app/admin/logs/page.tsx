'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { AdminShell } from '@/components/AdminShell';
import { adminFetch } from '@/lib/admin-session';
import type { LogLevel, NotificationLogEntry } from '@/lib/notifications/log';

const LEVEL_STYLE: Record<LogLevel, string> = {
  info: 'border-[#2A1A1C] text-[#B8ADA0]',
  warn: 'border-amber-500/40 text-amber-300',
  error: 'border-red-500/50 text-red-300',
};

const KIND_LABELS: Record<string, string> = {
  ticket: 'Ingresso',
  order: 'Pedido',
  test: 'Teste',
  usage: 'Cota',
  checkin: 'Portaria',
  coupon: 'Cupom',
};

export default function LogsPage() {
  return (
    <AdminShell tab="logs" title="Logs" subtitle="E-mails, PDFs e ações do painel">
      {({ password }) => <LogsPanel password={password} />}
    </AdminShell>
  );
}

function LogsPanel({ password }: { password: string }) {
  const [logs, setLogs] = useState<NotificationLogEntry[]>([]);
  const [level, setLevel] = useState<LogLevel | 'all'>('all');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(
    () =>
      adminFetch<{ logs?: NotificationLogEntry[] }>(password, `/api/admin/logs?level=${level}&limit=300`).then((json) => {
        if (json.success && json.logs) {
          setLogs(json.logs);
          setError(null);
        } else setError(json.error ?? 'Erro ao carregar logs.');
        setLoading(false);
      }),
    [password, level]
  );

  const refresh = () => {
    setLoading(true);
    void load();
  };

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        {(['all', 'error', 'warn', 'info'] as const).map((l) => (
          <button key={l} onClick={() => setLevel(l)} className={`px-3 py-2 font-label text-[8px] border ${level === l ? 'bg-[#C9A45C] text-[#0E0B0C] border-[#C9A45C]' : 'border-[#2A1A1C] text-[#B8ADA0] hover:border-[#C9A45C]/50'}`}>
            {l === 'all' ? 'Todos' : l === 'error' ? 'Erros' : l === 'warn' ? 'Avisos' : 'Info'}
          </button>
        ))}
        <button onClick={refresh} className="ml-auto p-2 border border-[#2A1A1C] hover:border-[#C9A45C] text-[#B8ADA0]" title="Atualizar">
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {error && <div className="p-4 border border-red-500/50 bg-red-950/30 text-xs text-red-200">{error}</div>}

      <div className="space-y-1.5">
        {logs.map((log) => (
          <div key={log.id} className={`bg-[#160F10] border p-3 text-xs ${LEVEL_STYLE[log.level]}`}>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-label text-[7px]">
              <span>{new Date(log.created_at).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}</span>
              <span className="text-[#C9A45C]">{KIND_LABELS[log.kind] ?? log.kind}</span>
              {log.email && <span>{log.email}</span>}
              {log.error_code && <span className="text-red-300">{log.error_code}</span>}
              {log.order_id && <span className="text-[#7A6F66]">pedido {log.order_id.slice(0, 8)}</span>}
            </div>
            <p className="text-[#F3ECE2] mt-1 leading-relaxed">{log.message}</p>
          </div>
        ))}
        {!loading && !logs.length && !error && <p className="text-xs text-[#7A6F66] py-8 text-center">Nenhum registro.</p>}
      </div>
    </div>
  );
}
