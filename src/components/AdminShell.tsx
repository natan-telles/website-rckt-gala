'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { Lock, LogOut } from 'lucide-react';
import { AdminNavTabs, type AdminTab } from './AdminNavTabs';
import { RocketTrophyIcon } from './RocketTrophyIcon';
import { login, storeSession, useAdminPassword, useAdminRole } from '@/lib/admin-session';
import { Button } from './ui/button';
import { Input } from './ui/input';

interface AdminShellProps {
  tab: AdminTab;
  title: string;
  subtitle?: string;
  /** Aceita a senha de portaria (só /admin/checkin) */
  allowCheckinRole?: boolean;
  children: (ctx: { password: string; role: 'admin' | 'checkin' }) => React.ReactNode;
}

// Casca das telas do painel: login por senha, cabeçalho e abas
export function AdminShell({ tab, title, subtitle, allowCheckinRole = false, children }: AdminShellProps) {
  const password = useAdminPassword();
  const role = useAdminRole();
  const [pw, setPw] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pw) return;
    setLoading(true);
    setError(null);
    const result = await login(pw);
    if (!result.ok) setError(result.error ?? 'Senha incorreta.');
    setLoading(false);
  };

  if (password === null) return <div className="min-h-screen bg-[#0E0B0C]" />;

  const needsLogin = !password || (role === 'checkin' && !allowCheckinRole);

  if (needsLogin) {
    return (
      <div className="min-h-screen bg-[#0E0B0C] text-[#F3ECE2] flex items-center justify-center p-4">
        <div className="gala-frame bg-[#160F10] p-8 max-w-sm w-full text-center shadow-2xl">
          <RocketTrophyIcon className="w-8 h-12 mx-auto mb-4" color="#C9A45C" />
          <span className="font-label text-[8px] text-[#C9A45C] block mb-2">Rocket Gala 26&apos; · Painel</span>
          <h1 className="font-display text-xl mb-2">Acesso restrito</h1>
          <p className="text-xs text-[#B8ADA0] mb-6">
            {role === 'checkin' && !allowCheckinRole ? 'Esta área exige a senha de administrador.' : allowCheckinRole ? 'Senha da portaria ou de administrador.' : 'Informe a senha de administrador.'}
          </p>
          <form onSubmit={handleLogin} className="space-y-3">
            <div className="relative">
              <Lock className="w-4 h-4 text-[#7A6F66] absolute left-3 top-3.5" />
              <Input type="password" value={pw} onChange={(e) => setPw(e.target.value)} placeholder="Senha" autoFocus className="pl-10" />
            </div>
            {error && <p className="text-xs text-[#B3121F]">{error}</p>}
            <Button type="submit" variant="gold" disabled={loading || !pw} className="w-full">
              {loading ? 'Entrando...' : 'Entrar'}
            </Button>
          </form>
          <Link href="/" className="block mt-5 font-label text-[8px] text-[#7A6F66] hover:text-[#F3ECE2]">
            ← Voltar ao site
          </Link>
        </div>
      </div>
    );
  }

  const isCheckinOnly = role === 'checkin';

  return (
    <main className="min-h-screen bg-[#0E0B0C] text-[#F3ECE2] px-4 py-4 pb-[calc(6.5rem+env(safe-area-inset-bottom))] md:p-8">
      <header className="max-w-7xl mx-auto border-b border-[#C9A45C]/30 pb-4 md:pb-6 mb-5 md:mb-8">
        <div className="flex items-center gap-3">
          <RocketTrophyIcon className="w-5 h-8 shrink-0" color="#C9A45C" />
          <div className="min-w-0 flex-1">
            <h1 className="font-display text-lg md:text-2xl leading-tight">
              <span className="hidden md:inline">Rocket Gala 26&apos; · </span>
              <span className="text-[#C9A45C]">{title}</span>
            </h1>
            {subtitle && <p className="font-label text-[8px] text-[#B8ADA0] mt-1 truncate">{subtitle}{isCheckinOnly ? ' · acesso de portaria' : ''}</p>}
          </div>
          <Link href="/" className="hidden sm:block font-label text-[8px] text-[#7A6F66] hover:text-[#F3ECE2]">
            Ver site
          </Link>
          <Button variant="ghost" size="icon" onClick={() => storeSession(null, null)} title="Sair" aria-label="Sair" className="border border-[#2A1A1C] hover:border-[#B3121F]">
            <LogOut className="size-4" />
          </Button>
        </div>
        {!isCheckinOnly && <AdminNavTabs activeTab={tab} />}
      </header>
      <div className="max-w-7xl mx-auto">{children({ password, role })}</div>
    </main>
  );
}
