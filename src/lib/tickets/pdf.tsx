import React from 'react';
import path from 'path';
import { Document, Page, Text, View, Image, StyleSheet, Font, renderToBuffer } from '@react-pdf/renderer';
import QRCode from 'qrcode';
import type { PublicTicket, TicketAccess, TicketKind } from '@/types/database';
import { TICKET_KINDS } from './kinds';
import { ACCESS_LABELS, BRAND, DAY, GALA, ticketBranding } from '@/lib/event';
import { logNotification } from '@/lib/notifications/log';

// Gera o PDF dos ingressos de um pedido: uma página por pessoa, com o mesmo QR Code
// que a portaria lê. Formato vertical (proporção de celular) para apresentar no check-in.

const FONT_DIR = path.join(process.cwd(), 'src', 'assets', 'fonts');
let fontsRegistered = false;
function registerFonts() {
  if (fontsRegistered) return;
  try {
    Font.register({
      family: 'Playfair',
      fonts: [
        { src: path.join(FONT_DIR, 'playfair-display-latin-400-normal.woff'), fontWeight: 400 },
        { src: path.join(FONT_DIR, 'playfair-display-latin-700-normal.woff'), fontWeight: 700 },
      ],
    });
    Font.register({
      family: 'Montserrat',
      fonts: [
        { src: path.join(FONT_DIR, 'montserrat-latin-400-normal.woff'), fontWeight: 400 },
        { src: path.join(FONT_DIR, 'montserrat-latin-600-normal.woff'), fontWeight: 600 },
      ],
    });
    Font.register({ family: 'Pinyon', src: path.join(FONT_DIR, 'pinyon-script-latin-400-normal.woff') });
    // Sem hifenização: nomes e títulos ficam inteiros
    Font.registerHyphenationCallback((word) => [word]);
    fontsRegistered = true;
  } catch (err) {
    console.warn('[PDF] Fontes da marca indisponíveis, usando Helvetica:', err);
  }
}

const COLORS = {
  bg: '#0E0B0C',
  card: '#160F10',
  wine: '#6B0F1A',
  bordeaux: '#3D0A10',
  border: '#2A1A1C',
  text: '#F3ECE2',
  muted: '#B8ADA0',
  dim: '#7A6F66',
  gold: '#C9A45C',
  red: '#B3121F',
  teal: '#2DD4BF',
  white: '#FFFFFF',
};

const styles = StyleSheet.create({
  page: { backgroundColor: COLORS.bg, padding: 22, fontFamily: 'Montserrat', color: COLORS.text },
  card: { backgroundColor: COLORS.card, borderWidth: 1, borderColor: COLORS.gold, flexGrow: 1 },
  header: { backgroundColor: COLORS.wine, paddingVertical: 18, paddingHorizontal: 20, borderBottomWidth: 1, borderBottomColor: COLORS.gold },
  headerKicker: { fontSize: 7, color: COLORS.text, letterSpacing: 3, fontWeight: 600 },
  headerTitle: { fontSize: 24, color: COLORS.gold, fontFamily: 'Playfair', fontWeight: 700, marginTop: 6, letterSpacing: 1 },
  headerScript: { fontSize: 15, color: COLORS.text, fontFamily: 'Pinyon', marginTop: 2 },
  body: { paddingVertical: 16, paddingHorizontal: 20 },
  kindRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  badge: { paddingVertical: 4, paddingHorizontal: 8, fontSize: 7, fontWeight: 600, letterSpacing: 2 },
  badgePaid: { backgroundColor: COLORS.gold, color: COLORS.bg },
  badgeCourtesy: { backgroundColor: COLORS.text, color: COLORS.bg },
  badgeVolunteer: { backgroundColor: COLORS.teal, color: COLORS.bg },
  access: { fontSize: 7, color: COLORS.gold, letterSpacing: 2, fontWeight: 600 },
  label: { fontSize: 6.5, color: COLORS.dim, letterSpacing: 2.5, marginBottom: 3 },
  name: { fontSize: 17, fontFamily: 'Playfair', fontWeight: 700, color: COLORS.text, marginBottom: 2 },
  email: { fontSize: 8, color: COLORS.muted, marginBottom: 12 },
  qrBox: { backgroundColor: COLORS.white, borderWidth: 1, borderColor: COLORS.gold, padding: 12, alignItems: 'center', alignSelf: 'center', marginBottom: 10 },
  qr: { width: 180, height: 180 },
  qrCaption: { fontSize: 6.5, color: COLORS.bg, letterSpacing: 2, marginTop: 6, fontWeight: 600 },
  code: { fontSize: 20, fontFamily: 'Playfair', fontWeight: 700, color: COLORS.gold, textAlign: 'center', letterSpacing: 3, marginBottom: 12 },
  divider: { borderTopWidth: 1, borderTopColor: COLORS.gold, opacity: 0.5, marginVertical: 10 },
  infoGrid: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 6 },
  infoCol: { width: '48%' },
  infoValue: { fontSize: 8.5, color: COLORS.text, fontWeight: 600 },
  infoSmall: { fontSize: 7.5, color: COLORS.muted, marginTop: 1 },
  dress: { fontSize: 8, color: COLORS.gold, fontWeight: 600, letterSpacing: 2, textAlign: 'center', marginTop: 4 },
  note: { fontSize: 7.5, color: COLORS.muted, textAlign: 'center', marginTop: 3 },
  footer: { borderTopWidth: 1, borderTopColor: COLORS.border, paddingVertical: 9, paddingHorizontal: 20, alignItems: 'center' },
  footerText: { fontSize: 6.5, color: COLORS.dim, letterSpacing: 1.5 },
});

export interface TicketPdfInput {
  /** Nome do comprador (aparece no rodapé quando difere do convidado) */
  buyerName: string;
  buyerEmail: string | null;
  tickets: Array<PublicTicket & { kind: TicketKind; note?: string | null }>;
}

function EventBlock({ access }: { access: TicketAccess }) {
  const showGala = access !== 'day';
  const showDay = access !== 'gala';
  return (
    <>
      {showGala && (
        <View style={styles.infoGrid}>
          <View style={styles.infoCol}>
            <Text style={styles.label}>ROCKET GALA</Text>
            <Text style={styles.infoValue}>{GALA.weekday} · {GALA.dateLabel}</Text>
            <Text style={styles.infoSmall}>{GALA.timeLabel} · {GALA.includes}</Text>
          </View>
          <View style={styles.infoCol}>
            <Text style={styles.label}>ONDE</Text>
            <Text style={styles.infoValue}>{GALA.venue}</Text>
            <Text style={styles.infoSmall}>{GALA.address} · {GALA.city}</Text>
          </View>
        </View>
      )}
      {showDay && (
        <View style={styles.infoGrid}>
          <View style={styles.infoCol}>
            <Text style={styles.label}>ROCKET DAY</Text>
            <Text style={styles.infoValue}>{DAY.weekday} · {DAY.dateLabel}</Text>
            <Text style={styles.infoSmall}>{DAY.timeLabel} · {DAY.includes}</Text>
          </View>
          <View style={styles.infoCol}>
            <Text style={styles.label}>ONDE</Text>
            <Text style={styles.infoValue}>{DAY.venue}</Text>
            <Text style={styles.infoSmall}>{DAY.city}</Text>
          </View>
        </View>
      )}
    </>
  );
}

function TicketsDocument({ buyerName, buyerEmail, tickets, qrs }: TicketPdfInput & { qrs: string[] }) {
  return (
    <Document title={`Ingressos · ${ticketBranding(tickets[0]?.access ?? 'gala').title}`} author={BRAND.organizer} subject="Ingresso">
      {tickets.map((ticket, i) => {
        const isCourtesy = ticket.kind === 'courtesy';
        const isVolunteer = ticket.kind === 'volunteer';
        const badgeStyle = isVolunteer ? styles.badgeVolunteer : isCourtesy ? styles.badgeCourtesy : styles.badgePaid;
        const brand = ticketBranding(ticket.access);
        return (
          <Page key={ticket.ticket_code} size={[420, 760]} style={styles.page}>
            <View style={styles.card}>
              <View style={styles.header}>
                <Text style={styles.headerKicker}>{BRAND.organizer.toUpperCase()}</Text>
                <Text style={styles.headerTitle}>{brand.title}</Text>
                <Text style={styles.headerScript}>{isVolunteer ? 'Equipe do evento' : isCourtesy ? 'Convidado especial' : brand.tagline}</Text>
              </View>

              <View style={styles.body}>
                <View style={styles.kindRow}>
                  <Text style={[styles.badge, badgeStyle]}>{TICKET_KINDS[ticket.kind].short}</Text>
                  <Text style={styles.access}>{ACCESS_LABELS[ticket.access].events.toUpperCase()}</Text>
                </View>

                <Text style={styles.label}>CONVIDADO{tickets.length > 1 ? ` ${i + 1} DE ${tickets.length}` : ''}</Text>
                <Text style={styles.name}>{ticket.attendee_name.toUpperCase()}</Text>
                <Text style={styles.email}>
                  {ticket.attendee_name.trim().toLowerCase() === buyerName.trim().toLowerCase()
                    ? buyerEmail ?? 'Entrega via WhatsApp'
                    : `Compra de ${buyerName}`}
                </Text>

                <View style={styles.qrBox}>
                  {/* eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image não aceita alt */}
                  <Image src={qrs[i]} style={styles.qr} />
                  <Text style={styles.qrCaption}>QR CODE VÁLIDO PARA ENTRADA</Text>
                </View>
                <Text style={styles.code}>{ticket.ticket_code}</Text>

                <View style={styles.divider} />
                <EventBlock access={ticket.access} />
                <View style={styles.divider} />

                {ticket.access !== 'day' && <Text style={styles.dress}>DRESS CODE: GALA · VENHA VESTIDO PARA O TAPETE VERMELHO</Text>}
                <Text style={styles.note}>Ingresso pessoal. Apresente o QR Code (ou o código) na portaria.</Text>
                {ticket.note ? <Text style={styles.note}>{isVolunteer ? 'Função' : 'Cortesia'}: {ticket.note}</Text> : null}
              </View>

              <View style={styles.footer}>
                <Text style={styles.footerText}>{brand.title} · {BRAND.instagram.toUpperCase()}</Text>
              </View>
            </View>
          </Page>
        );
      })}
    </Document>
  );
}

// Renderiza o PDF e devolve o Buffer (para download ou anexo de e-mail)
export async function renderTicketsPdf(input: TicketPdfInput): Promise<Buffer> {
  registerFonts();
  const qrs = await Promise.all(
    input.tickets.map((t) =>
      QRCode.toDataURL(t.ticket_code, { width: 600, margin: 1, errorCorrectionLevel: 'M', color: { dark: '#0E0B0C', light: '#FFFFFF' } })
    )
  );
  const buffer = await renderToBuffer(<TicketsDocument {...input} qrs={qrs} />);
  return Buffer.from(buffer);
}

export function ticketsPdfFilename(orderOrCode: string) {
  return `ingressos-rocket-gala-${orderOrCode.slice(0, 8).toUpperCase()}.pdf`;
}

export interface TicketPdfAttachment {
  filename: string;
  content: Buffer;
}

// Versão "segura" para anexar em e-mail: nunca lança; se falhar, loga e devolve null
export async function buildTicketsPdfAttachment(input: TicketPdfInput, orderId?: string | null): Promise<TicketPdfAttachment | null> {
  try {
    const name = input.tickets.length === 1 ? input.tickets[0].ticket_code : (orderId ?? 'pedido');
    return { filename: ticketsPdfFilename(name), content: await renderTicketsPdf(input) };
  } catch (err) {
    console.error(`[PDF] Falha ao gerar ingressos do pedido ${orderId}:`, err);
    await logNotification({
      level: 'warn',
      kind: 'ticket',
      message: `PDF dos ingressos do pedido ${orderId ?? '?'} não pôde ser gerado; e-mail segue sem o anexo.`,
      orderId,
      email: input.buyerEmail,
      errorCode: 'pdf_generation_failed',
    });
    return null;
  }
}
