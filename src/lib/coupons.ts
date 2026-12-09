import { COUPON } from '@/lib/event';

// Regras de cupom compartilhadas entre o site, as rotas e o painel. Sem dependência de servidor:
// o checkout (browser) usa a mesma normalização que o banco (coupon_check em schema.sql).

/** Mesmo formato do CHECK da tabela coupons */
const CODE_PATTERN = /^[A-Z0-9_-]{3,40}$/;

/** Trim + só A-Z, 0-9, _ e - + maiúsculas. Igual ao regexp_replace/upper do SQL (tira antes de subir a caixa). */
export function normalizeCouponCode(raw: unknown): string {
  return typeof raw === 'string' ? raw.replace(/[^A-Za-z0-9_-]/g, '').toUpperCase() : '';
}

export function isValidCouponCode(code: string): boolean {
  return CODE_PATTERN.test(code);
}

/** Erros devolvidos pelo SQL (create_order / coupon_preview) → HTTP + mensagem. Estilo de CREATE_ERRORS. */
export const COUPON_ERRORS: Record<string, { status: number; message: string }> = {
  // Inexistente, pausado e vencido têm a mesma mensagem. "Não vale para este ingresso" e "esgotado" só
  // aparecem para código que existe: aceito de propósito (o código é público e as tentativas têm limite).
  coupon_invalid: { status: 400, message: 'Cupom inválido ou expirado.' },
  coupon_not_applicable: { status: 400, message: 'Este cupom não vale para este ingresso.' },
  coupon_exhausted: { status: 409, message: 'Este cupom atingiu o limite de usos.' },
  // Cupom exclusivo de quem comprou o Day. Só sim/não: nada do pedido do Day é revelado (pequeno oráculo
  // "este e-mail comprou o Day?", aceito e mitigado pelo limite de tentativas por IP).
  coupon_email_required: { status: 400, message: 'Informe o e-mail da compra do Rocket Day e clique em Aplicar.' },
  coupon_not_day_buyer: { status: 400, message: 'Este cupom é exclusivo para quem comprou o ingresso do Rocket Day. Use o mesmo e-mail da compra.' },
};

/**
 * Limite de tentativas de cupom por IP, com um balde para cada rota (validate e checkout). Folgado de propósito:
 * o código é público (circula por link e WhatsApp) e muita gente compartilha o mesmo IP (CGNAT, Wi-Fi da igreja).
 * O objetivo é frear tentativa em massa de adivinhar códigos, não proteger o código.
 */
export const COUPON_RATE_LIMIT = { attempts: 100, windowMs: 15 * 60 * 1000 };
export const couponRateKey = (scope: 'validate' | 'checkout', ip: string) => `coupon-${scope}:${ip}`;

/** Canal vira utm_source: aparece em orders.source e em /admin/analytics */
export type CouponChannel = 'link' | 'whatsapp' | 'email';

/** Link da landing com o cupom já aplicado: /?cupom=CODIGO&utm_source=<canal>#ingressos */
export function couponShareUrl(appUrl: string, code: string, channel: CouponChannel): string {
  return `${appUrl.replace(/\/$/, '')}/?cupom=${encodeURIComponent(code)}&utm_source=${channel}#ingressos`;
}

export function couponWhatsAppText(appUrl: string, code: string, percentOff: number, requiresDayBuyer = false): string {
  return COUPON.whatsappMessage(code, percentOff, couponShareUrl(appUrl, code, 'whatsapp'), requiresDayBuyer);
}

/** Abre o WhatsApp com a mensagem pronta (sem escolher o contato; envio é unitário, pelo próprio admin) */
export function whatsAppShareUrl(text: string): string {
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}
