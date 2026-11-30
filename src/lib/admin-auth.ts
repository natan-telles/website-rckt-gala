import { timingSafeEqual } from 'crypto';
import type { NextRequest } from 'next/server';

/**
 * Dois níveis de acesso ao painel:
 * - admin:   ADMIN_PASSWORD — tudo.
 * - checkin: ADMIN_CHECKIN_PASSWORD (opcional) — só a portaria (validar ingressos e ver o contador).
 *   Útil para dar à equipe da entrada no dia da festa sem expor aprovação de pagamento, exclusão etc.
 */
export type AdminRole = 'admin' | 'checkin';

const DEV_FALLBACK_PASSWORD = 'admin123';

// Em produção a senha é obrigatória: sem ela o painel não abre (em vez de aceitar "admin123").
function adminPassword(): string | null {
  const configured = process.env.ADMIN_PASSWORD?.trim();
  if (configured) return configured;
  if (process.env.NODE_ENV === 'production') {
    console.error('[ADMIN] ADMIN_PASSWORD não configurada: painel bloqueado.');
    return null;
  }
  return DEV_FALLBACK_PASSWORD;
}

function checkinPassword(): string | null {
  return process.env.ADMIN_CHECKIN_PASSWORD?.trim() || null;
}

// Comparação em tempo constante: o tempo de resposta não revela quantos caracteres bateram
function safeEquals(a: string, b: string) {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export function resolveRole(password: string | null | undefined): AdminRole | null {
  if (!password) return null;
  const admin = adminPassword();
  if (admin && safeEquals(password, admin)) return 'admin';
  const checkin = checkinPassword();
  if (checkin && safeEquals(password, checkin)) return 'checkin';
  return null;
}

/** Senha completa de admin (comportamento antigo de checkAdminAuth) */
export function checkAdminAuth(req: NextRequest) {
  return resolveRole(req.headers.get('x-admin-password')) === 'admin';
}

/** Admin OU senha da portaria */
export function checkCheckinAuth(req: NextRequest) {
  return resolveRole(req.headers.get('x-admin-password')) !== null;
}
