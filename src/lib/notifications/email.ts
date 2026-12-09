import { Resend } from 'resend';
import QRCode from 'qrcode';
import { logNotification, NotificationKind } from './log';
import { ACCESS_LABELS, BRAND, COUPON, DAY, GALA, ticketBranding } from '@/lib/event';
import { getAppUrl } from '@/lib/app-url';
import type { PublicTicket, TicketAccess, TicketKind } from '@/types/database';

const resendApiKey = process.env.RESEND_API_KEY;
const resend = resendApiKey ? new Resend(resendApiKey) : null;
const emailFrom = process.env.EMAIL_FROM || 'Rocket Gala <onboarding@resend.dev>';
// URL pública lida em runtime (APP_URL > NEXT_PUBLIC_APP_URL), igual ao resto do site
const appUrl = () => getAppUrl();
const unsubscribeApiUrl = () => `${appUrl()}/api/unsubscribe`;

export interface SendResult {
  success: boolean;
  id?: string;
  simulated: boolean;
  error?: string;
  /** Nome do erro do Resend, ex.: daily_quota_exceeded, rate_limit_exceeded */
  errorCode?: string;
  /** true quando o Resend recusou por cota diária ou mensal esgotada */
  quotaExceeded: boolean;
}

export const QUOTA_ERROR_CODES = ['daily_quota_exceeded', 'monthly_quota_exceeded'];

export function isQuotaError(code?: string | null) {
  return Boolean(code && QUOTA_ERROR_CODES.includes(code));
}

const KIND_LABELS: Record<NotificationKind, string> = {
  ticket: 'Ingresso',
  order: 'Pedido',
  test: 'Teste',
  usage: 'Cota',
  checkin: 'Portaria',
  coupon: 'Cupom',
};

interface EmailAttachment {
  filename: string;
  /** conteúdo em base64 */
  content: string;
  contentType: string;
  /** quando definido, a imagem pode ser referenciada no HTML como <img src="cid:..."> */
  contentId?: string;
}

interface DeliverContext {
  kind: NotificationKind;
  to: string;
  name: string;
  subject: string;
  html: string;
  orderId?: string | null;
  meta?: Record<string, unknown>;
  /** Linhas extras impressas no simulador (sem RESEND_API_KEY) */
  simulatorLines?: string[];
  attachments?: EmailAttachment[];
}

// Ponto único de envio: chama o Resend, classifica o erro (cota, rate limit, etc.)
// e grava em notification_logs toda falha — e o sucesso dos ingressos.
async function deliver(ctx: DeliverContext): Promise<SendResult> {
  const label = KIND_LABELS[ctx.kind];

  if (!resend) {
    console.log('------------------------------------------------------------');
    console.log(`[SIMULADOR DE E-MAIL ROCKET GALA] ${label}`);
    console.log(`Para: ${ctx.to} (${ctx.name})`);
    console.log(`Assunto: ${ctx.subject}`);
    for (const line of ctx.simulatorLines ?? []) console.log(line);
    console.log('------------------------------------------------------------');
    return { success: true, simulated: true, quotaExceeded: false };
  }

  try {
    const { data, error } = await resend.emails.send({
      from: emailFrom,
      to: ctx.to,
      subject: ctx.subject,
      html: ctx.html,
      headers: {
        'List-Unsubscribe': `<${unsubscribeApiUrl()}>`,
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      },
      attachments: ctx.attachments,
    });

    if (error) {
      const errorCode = (error as { name?: string }).name;
      const quotaExceeded = isQuotaError(errorCode);
      console.error(`[Resend Error] Falha ao enviar ${label} para ${ctx.to}:`, error);
      await logNotification({
        level: 'error',
        kind: ctx.kind,
        message: quotaExceeded
          ? `${label} NÃO enviado para ${ctx.to}: cota do Resend esgotada (${errorCode}).`
          : `${label} NÃO enviado para ${ctx.to}: ${error.message}`,
        email: ctx.to,
        orderId: ctx.orderId,
        errorCode,
        meta: { ...ctx.meta, subject: ctx.subject },
      });
      return { success: false, simulated: false, error: error.message, errorCode, quotaExceeded };
    }

    console.log(`[Resend Success] ${label} enviado para ${ctx.to} (ID: ${data?.id})`);
    if (ctx.kind === 'ticket') {
      await logNotification({
        level: 'info',
        kind: 'ticket',
        message: `Ingressos enviados para ${ctx.to}.`,
        email: ctx.to,
        orderId: ctx.orderId,
        meta: { ...ctx.meta, resendId: data?.id },
      });
    }
    return { success: true, id: data?.id, simulated: false, quotaExceeded: false };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'erro desconhecido';
    console.error(`[Resend Exception] Falha ao enviar ${label} para ${ctx.to}:`, err);
    await logNotification({
      level: 'error',
      kind: ctx.kind,
      message: `${label} NÃO enviado para ${ctx.to}: exceção de conexão (${message}).`,
      email: ctx.to,
      orderId: ctx.orderId,
      errorCode: 'exception',
      meta: { ...ctx.meta, subject: ctx.subject },
    });
    return { success: false, simulated: false, error: message, errorCode: 'exception', quotaExceeded: false };
  }
}

// ==============================================================================
// Layout base (tabela, compatível com Gmail/Outlook) na identidade da Gala
// ==============================================================================
const C = {
  bg: '#0E0B0C',
  card: '#160F10',
  wine: '#6B0F1A',
  gold: '#C9A45C',
  ivory: '#F3ECE2',
  muted: '#B8ADA0',
  dim: '#7A6F66',
  border: '#2A1A1C',
};

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] as string);
}

function layout({ title, kicker, heading, script, body, footerDate = GALA.dateShort }: { title: string; kicker: string; heading: string; script?: string; body: string; footerDate?: string }) {
  return `
<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(title)}</title>
</head>
<body style="margin: 0; padding: 0; background-color: ${C.bg}; font-family: 'Montserrat', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: ${C.ivory};">
  <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color: ${C.bg}; padding: 18px 8px;">
    <tr>
      <td align="center">
        <table width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width: 480px; background-color: ${C.card}; border: 1px solid ${C.gold};">
          <tr>
            <td style="padding: 22px 20px; background-color: ${C.wine}; border-bottom: 1px solid ${C.gold};">
              <div style="font-size: 10px; font-weight: 600; text-transform: uppercase; letter-spacing: 3px; color: ${C.ivory};">${escapeHtml(kicker)}</div>
              <div style="font-family: 'Playfair Display', Georgia, 'Times New Roman', serif; font-size: 26px; font-weight: 700; letter-spacing: 1px; margin-top: 6px; color: ${C.gold};">${escapeHtml(heading)}</div>
              ${script ? `<div style="font-family: 'Pinyon Script', 'Brush Script MT', cursive; font-size: 20px; color: ${C.ivory}; margin-top: 2px;">${escapeHtml(script)}</div>` : ''}
            </td>
          </tr>
          <tr>
            <td style="padding: 24px 20px;">
              ${body}
            </td>
          </tr>
          <tr>
            <td style="padding: 12px 20px; background-color: ${C.bg}; border-top: 1px solid ${C.border}; text-align: center; font-size: 9px; letter-spacing: 2px; text-transform: uppercase; color: ${C.dim};">
              ${escapeHtml(heading)} · ${escapeHtml(footerDate)} · ${escapeHtml(BRAND.instagram)}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

const goldLine = `<div style="height: 1px; background-color: ${C.gold}; opacity: 0.5; margin: 18px 0;"></div>`;

function eventInfoHtml(access: PublicTicket['access']) {
  const rows: string[] = [];
  if (access !== 'day') {
    rows.push(`<tr>
      <td style="padding: 10px 12px; border-left: 2px solid ${C.gold}; background-color: ${C.bg};">
        <div style="font-size: 9px; letter-spacing: 2px; text-transform: uppercase; color: ${C.gold};">Rocket Gala</div>
        <div style="font-size: 12px; font-weight: 600; margin-top: 3px; color: ${C.ivory};">${GALA.weekday}, ${GALA.dateLabel} · ${GALA.timeLabel}</div>
        <div style="font-size: 11px; color: ${C.muted}; margin-top: 2px;">${GALA.venue} · ${GALA.address} · ${GALA.includes}</div>
        <div style="font-size: 11px; color: ${C.muted}; margin-top: 2px;">Dress code: <strong style="color: ${C.ivory};">GALA</strong>. Venha vestido para o tapete vermelho.</div>
      </td>
    </tr>`);
  }
  if (access !== 'gala') {
    rows.push(`<tr><td style="height: 8px;"></td></tr><tr>
      <td style="padding: 10px 12px; border-left: 2px solid ${C.gold}; background-color: ${C.bg};">
        <div style="font-size: 9px; letter-spacing: 2px; text-transform: uppercase; color: ${C.gold};">Rocket Day</div>
        <div style="font-size: 12px; font-weight: 600; margin-top: 3px; color: ${C.ivory};">${DAY.weekday}, ${DAY.dateLabel} · ${DAY.timeLabel}</div>
        <div style="font-size: 11px; color: ${C.muted}; margin-top: 2px;">${DAY.venue} · ${DAY.address} · ${DAY.includes}</div>
      </td>
    </tr>`);
  }
  return `<table width="100%" border="0" cellspacing="0" cellpadding="0" style="margin: 0 0 6px 0;">${rows.join('')}</table>`;
}

// ==============================================================================
// E-mail de ingressos (pagamento confirmado, cortesia ou voluntário)
// ==============================================================================
export interface TicketEmailPayload {
  to: string;
  name: string;
  orderId?: string | null;
  tickets: PublicTicket[];
  kind?: TicketKind;
  receiptUrl?: string | null;
  /** PDF com todos os ingressos para ir em anexo */
  pdf?: { filename: string; content: Buffer } | null;
}

function ticketCardHtml(ticket: PublicTicket, index: number, hasQr: boolean) {
  return `
  <table width="100%" border="0" cellspacing="0" cellpadding="0" style="margin: 0 0 14px 0; border: 1px solid ${C.border}; background-color: ${C.bg};">
    <tr>
      <td style="padding: 14px; text-align: center;">
        <div style="font-size: 9px; letter-spacing: 2px; text-transform: uppercase; color: ${C.dim};">Convidado</div>
        <div style="font-family: 'Playfair Display', Georgia, serif; font-size: 18px; font-weight: 700; color: ${C.ivory}; margin: 4px 0 10px 0;">${escapeHtml(ticket.attendee_name)}</div>
        ${
          hasQr
            ? `<div style="display: inline-block; padding: 10px; background-color: #FFFFFF; border: 1px solid ${C.gold};">
                 <img src="cid:ticket-qr-${index}" alt="QR Code do ingresso ${escapeHtml(ticket.ticket_code)}" width="180" height="180" style="display: block; width: 180px; height: 180px;">
               </div>`
            : ''
        }
        <div style="font-family: 'Playfair Display', Georgia, serif; font-size: 22px; font-weight: 700; letter-spacing: 3px; color: ${C.gold}; margin-top: 10px;">${escapeHtml(ticket.ticket_code)}</div>
        <div style="font-size: 9px; letter-spacing: 2px; text-transform: uppercase; color: ${C.muted}; margin-top: 4px;">${escapeHtml(ACCESS_LABELS[ticket.access].events)}</div>
      </td>
    </tr>
  </table>`;
}

export function getTicketEmailHtml({ name, tickets, kind = 'paid', receiptUrl, pdf, hasQr }: Omit<TicketEmailPayload, 'to'> & { hasQr: boolean }) {
  const isCourtesy = kind === 'courtesy';
  const isVolunteer = kind === 'volunteer';
  const plural = tickets.length > 1;
  const brand = ticketBranding(tickets[0]?.access ?? 'gala');
  const intro = isVolunteer
    ? `Este é o seu <strong style="color: ${C.ivory};">acesso de voluntário</strong> ao ${brand.name}. Apresente o QR Code abaixo na portaria. Vale também mostrar só o código.`
    : isCourtesy
      ? `Você é nosso <strong style="color: ${C.ivory};">convidado especial</strong> no ${brand.name}. Apresente o QR Code abaixo na portaria. Vale também mostrar só o código.`
      : plural
        ? `Pagamento confirmado. Abaixo estão os <strong style="color: ${C.ivory};">${tickets.length} ingressos</strong> da sua compra, um para cada convidado. Encaminhe para eles ou apresente tudo junto na portaria.`
        : `Pagamento confirmado. ${brand.seatLine}: apresente o QR Code abaixo na portaria. Vale também mostrar só o código.`;

  const body = `
    <p style="font-size: 14px; margin: 0 0 12px 0; color: ${C.ivory};">Olá, <strong>${escapeHtml(name)}</strong>.</p>
    <p style="font-size: 12px; line-height: 1.7; margin: 0 0 16px 0; color: ${C.muted};">${intro}</p>
    ${pdf ? `<p style="font-size: 11px; line-height: 1.6; margin: 0 0 16px 0; color: ${C.muted};">📎 ${plural ? 'Os ingressos também vão' : 'O ingresso também vai'} em <strong style="color: ${C.ivory};">PDF anexo</strong> (${escapeHtml(pdf.filename)}). Salve no celular para apresentar na entrada.</p>` : ''}
    ${tickets.map((t, i) => ticketCardHtml(t, i, hasQr)).join('')}
    ${
      hasQr
        ? `<p style="font-size: 10px; line-height: 1.5; margin: 0 0 16px 0; text-align: center; color: ${C.dim};">Não está vendo as imagens? Abra o PDF anexo ou consulte seus ingressos em <a href="${appUrl()}" style="color: ${C.gold}; text-decoration: underline;">${appUrl().replace(/^https?:\/\//, '')}</a> pelo seu e-mail ou WhatsApp.</p>`
        : ''
    }
    ${goldLine}
    ${eventInfoHtml(tickets[0]?.access ?? 'gala')}
    ${receiptUrl ? `<p style="font-size: 11px; margin: 12px 0 0 0;"><a href="${receiptUrl}" style="color: ${C.gold}; text-decoration: underline;">Ver comprovante de pagamento &rarr;</a></p>` : ''}
    ${goldLine}
    <p style="font-size: 10px; line-height: 1.5; margin: 0; color: ${C.dim};">Você está recebendo este e-mail referente aos seus ingressos do ${escapeHtml(brand.name)}. Dúvidas: responda este e-mail ou chame no Instagram ${escapeHtml(BRAND.instagram)}.</p>
  `;

  return layout({
    title: `Ingresso confirmado · ${brand.title}`,
    kicker: BRAND.organizer,
    heading: brand.title,
    script: isVolunteer ? 'Equipe do evento' : isCourtesy ? 'Convidado especial' : brand.closing,
    body,
    footerDate: brand.dateShort,
  });
}

// Gera o PNG do QR Code (mesmo conteúdo que a portaria lê: o código puro)
async function buildQrAttachment(ticketCode: string, index: number): Promise<EmailAttachment | null> {
  try {
    const png = await QRCode.toBuffer(ticketCode, {
      type: 'png',
      width: 440,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#0E0B0C', light: '#FFFFFF' },
    });
    return { filename: `qrcode-${ticketCode}.png`, content: png.toString('base64'), contentType: 'image/png', contentId: `ticket-qr-${index}` };
  } catch (err) {
    console.error(`[Ingresso] Falha ao gerar QR Code de ${ticketCode}:`, err);
    return null;
  }
}

export async function sendTicketEmail({ to, name, orderId, tickets, kind = 'paid', receiptUrl, pdf }: TicketEmailPayload): Promise<SendResult> {
  const plural = tickets.length > 1;
  const brand = ticketBranding(tickets[0]?.access ?? 'gala');
  const subject = kind === 'volunteer'
    ? `✨ Seu acesso de voluntário · ${brand.title} (${tickets[0]?.ticket_code ?? ''})`
    : kind === 'courtesy'
      ? `✨ Seu convite · ${brand.title} (${tickets[0]?.ticket_code ?? ''})`
      : plural
        ? `✨ Seus ${tickets.length} ingressos · ${brand.title}`
        : `✨ Ingresso confirmado · ${brand.title} (${tickets[0]?.ticket_code ?? ''})`;

  const qrs = await Promise.all(tickets.map((t, i) => buildQrAttachment(t.ticket_code, i)));
  const hasQr = qrs.every((q) => q !== null);
  const attachments: EmailAttachment[] = hasQr ? (qrs as EmailAttachment[]) : [];
  if (pdf) attachments.push({ filename: pdf.filename, content: pdf.content.toString('base64'), contentType: 'application/pdf' });

  const html = getTicketEmailHtml({ name, tickets, kind, receiptUrl, pdf, hasQr });

  return deliver({
    kind: 'ticket',
    to,
    name,
    subject,
    html,
    orderId,
    meta: { codes: tickets.map((t) => t.ticket_code), kind, qrAttached: hasQr, pdfAttached: Boolean(pdf) },
    simulatorLines: [
      ...tickets.map((t) => `Ingresso: ${t.ticket_code} · ${t.attendee_name} · ${ACCESS_LABELS[t.access].short}`),
      `QR Codes: ${hasQr ? 'anexados' : 'não gerados'}`,
      `PDF: ${pdf ? 'anexado (' + pdf.filename + ')' : 'não'}`,
    ],
    attachments: attachments.length ? attachments : undefined,
  });
}

// ==============================================================================
// E-mail de cupom (envio unitário pelo painel, /admin/products)
// E-mail não roda JavaScript, então não existe botão que copie o código: o cupom vai em texto
// grande e o botão abre o site com ?cupom= (o "Copiar" de verdade fica no banner e no checkout).
// ==============================================================================
export interface CouponEmailPayload {
  to: string;
  code: string;
  percentOff: number;
  /** null = vale para qualquer ingresso */
  access: TicketAccess | null;
  /** ISO; vazio = sem validade */
  expiresAt?: string | null;
  /** Link completo, já com ?cupom= e utm_source=email (couponShareUrl) */
  link: string;
  /** Cupom exclusivo de quem comprou o Rocket Day: o e-mail pede o mesmo e-mail da compra */
  requiresDayBuyer?: boolean;
}

export function getCouponEmailHtml({ code, percentOff, access, expiresAt, link, requiresDayBuyer }: Omit<CouponEmailPayload, 'to'>) {
  const brand = ticketBranding(access ?? 'both');
  const expires = expiresAt
    ? COUPON.emailExpires(new Date(expiresAt).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'America/Sao_Paulo' }))
    : '';

  const body = `
    <p style="font-size: 14px; margin: 0 0 12px 0; color: ${C.ivory};">Olá!</p>
    <p style="font-size: 12px; line-height: 1.7; margin: 0 0 20px 0; color: ${C.muted};">${escapeHtml(COUPON.emailIntro(percentOff))}</p>
    <table width="100%" border="0" cellspacing="0" cellpadding="0">
      <tr>
        <td align="center" style="padding: 18px 12px; border: 1px dashed ${C.gold}; background-color: ${C.bg};">
          <div style="font-size: 9px; letter-spacing: 2px; text-transform: uppercase; color: ${C.dim};">${escapeHtml(COUPON.emailCodeLabel)}</div>
          <div style="font-family: 'Playfair Display', Georgia, serif; font-size: 30px; font-weight: 700; letter-spacing: 4px; color: ${C.gold}; margin-top: 6px; word-break: break-all;">${escapeHtml(code)}</div>
          <div style="font-size: 10px; letter-spacing: 2px; text-transform: uppercase; color: ${C.muted}; margin-top: 6px;">${percentOff}% de desconto</div>
        </td>
      </tr>
    </table>
    <div style="text-align: center; margin: 22px 0 8px 0;">
      <a href="${escapeHtml(link)}" style="display: inline-block; padding: 14px 28px; background-color: ${C.wine}; border: 1px solid ${C.gold}; color: ${C.ivory}; font-size: 11px; font-weight: 600; letter-spacing: 3px; text-transform: uppercase; text-decoration: none;">${escapeHtml(COUPON.emailButton)}</a>
    </div>
    <p style="font-size: 11px; line-height: 1.6; margin: 16px 0 0 0; color: ${C.muted};">${escapeHtml(`${COUPON.emailScope(access)} ${expires}`.trim())}</p>
    ${requiresDayBuyer ? `<p style="font-size: 11px; line-height: 1.6; margin: 8px 0 0 0; color: ${C.gold};">${escapeHtml(COUPON.emailDayOnly)}</p>` : ''}
    <p style="font-size: 10px; line-height: 1.6; margin: 8px 0 0 0; color: ${C.dim};">${escapeHtml(COUPON.emailFallback)}</p>
    ${goldLine}
    ${eventInfoHtml(access ?? 'both')}
  `;

  return layout({
    title: `Seu cupom · ${brand.title}`,
    kicker: BRAND.organizer,
    heading: brand.title,
    script: COUPON.emailScript,
    body,
    footerDate: brand.dateShort,
  });
}

export async function sendCouponEmail({ to, ...payload }: CouponEmailPayload): Promise<SendResult> {
  return deliver({
    kind: 'coupon',
    to,
    name: 'Convidado',
    subject: COUPON.emailSubject(payload.percentOff),
    html: getCouponEmailHtml(payload),
    meta: { code: payload.code, percentOff: payload.percentOff },
    simulatorLines: [`Cupom: ${payload.code} (${payload.percentOff}%)`, `Link: ${payload.link}`],
  });
}

// ==============================================================================
// E-mail de teste (painel admin)
// ==============================================================================
export async function sendTestTicketEmail(to: string): Promise<SendResult> {
  return sendTicketEmail({
    to,
    name: 'Convidado de Teste',
    tickets: [
      { attendee_name: 'Convidado de Teste', ticket_code: 'RG-TESTE001', access: 'both' },
    ],
    kind: 'paid',
  });
}
