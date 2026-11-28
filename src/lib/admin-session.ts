'use client';

import { useSyncExternalStore } from 'react';

// Sessão do painel guardada no sessionStorage (senha enviada no header x-admin-password).
// Um "store" mínimo para as telas reagirem ao login/logout feitos em qualquer aba do admin.
const ADMIN_PW_KEY = 'rocket_gala_admin_pw';
const ADMIN_ROLE_KEY = 'rocket_gala_admin_role';

export type AdminRole = 'admin' | 'checkin';

const listeners = new Set<() => void>();

function subscribe(cb: () => void) {
  listeners.add(cb);
  window.addEventListener('storage', cb);
  return () => {
    listeners.delete(cb);
    window.removeEventListener('storage', cb);
  };
}

export function storeSession(password: string | null, role: AdminRole | null) {
  if (password) sessionStorage.setItem(ADMIN_PW_KEY, password);
  else sessionStorage.removeItem(ADMIN_PW_KEY);
  if (role) sessionStorage.setItem(ADMIN_ROLE_KEY, role);
  else sessionStorage.removeItem(ADMIN_ROLE_KEY);
  listeners.forEach((cb) => cb());
}

/** '' = deslogado; null = ainda no servidor (sem sessionStorage) */
export function useAdminPassword(): string | null {
  return useSyncExternalStore(subscribe, () => sessionStorage.getItem(ADMIN_PW_KEY) ?? '', () => null);
}

export function useAdminRole(): AdminRole {
  return useSyncExternalStore(subscribe, () => (sessionStorage.getItem(ADMIN_ROLE_KEY) as AdminRole | null) ?? 'admin', () => 'admin');
}

export async function login(password: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch('/api/admin/auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    });
    const data = await res.json();
    if (res.ok && data.success) {
      storeSession(password, (data.role as AdminRole) ?? 'admin');
      return { ok: true };
    }
    return { ok: false, error: data.error || 'Senha incorreta.' };
  } catch {
    return { ok: false, error: 'Não foi possível comunicar com o servidor.' };
  }
}

/** fetch com a senha do admin no header; devolve o JSON já lido */
export async function adminFetch<T = Record<string, unknown>>(password: string, url: string, init: RequestInit = {}): Promise<T & { success: boolean; error?: string }> {
  const res = await fetch(url, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init.headers ?? {}), 'x-admin-password': password },
    cache: 'no-store',
  });
  const json = (await res.json().catch(() => ({ success: false, error: `HTTP ${res.status}` }))) as T & { success: boolean; error?: string };
  if (res.status === 401) storeSession(null, null);
  return json;
}
