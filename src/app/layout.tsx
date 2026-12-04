import type { Metadata } from "next";
import { Suspense } from "react";
import localFont from "next/font/local";
import "./globals.css";
import { CookieConsent } from "@/components/CookieConsent";
import { PageViewTracker } from "@/components/PageViewTracker";

// Tipografia do briefing: títulos em Playfair (caixa alta), detalhes manuscritos em Pinyon,
// texto e botões em Montserrat leve com letras espaçadas.
// As fontes ficam em src/assets/fonts (self-hosted): o build não depende do Google Fonts
// e o gerador de PDF usa os mesmos arquivos.
const playfair = localFont({
  src: [
    { path: "../assets/fonts/playfair-display-latin-400-normal.woff", weight: "400", style: "normal" },
    { path: "../assets/fonts/playfair-display-latin-700-normal.woff", weight: "700", style: "normal" },
  ],
  variable: "--font-playfair",
  display: "swap",
});

const pinyon = localFont({
  src: "../assets/fonts/pinyon-script-latin-400-normal.woff",
  weight: "400",
  variable: "--font-pinyon",
  display: "swap",
});

const montserrat = localFont({
  src: [
    { path: "../assets/fonts/montserrat-latin-300-normal.woff", weight: "300", style: "normal" },
    { path: "../assets/fonts/montserrat-latin-400-normal.woff", weight: "400", style: "normal" },
    { path: "../assets/fonts/montserrat-latin-500-normal.woff", weight: "500", style: "normal" },
    { path: "../assets/fonts/montserrat-latin-600-normal.woff", weight: "600", style: "normal" },
  ],
  variable: "--font-montserrat",
  display: "swap",
});

export const metadata: Metadata = {
  title: "ROCKET GALA 26' · 18.12 · Lagoinha SJC",
  description:
    "Uma noite de gala. Um troféu desaparecido. Você é o convidado. Ingressos para a Rocket Gala (18/12) e o Rocket Day (05/12).",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="pt-BR" className={`${playfair.variable} ${pinyon.variable} ${montserrat.variable} dark`}>
      <body className="min-h-screen bg-[#0E0B0C] text-[#F3ECE2] selection:bg-[#6B0F1A] selection:text-[#F3ECE2] antialiased relative">
        {/* Grão de filme sutil por cima de tudo (fotos P&B com granulação, do briefing) */}
        <div className="fixed -inset-[10%] pointer-events-none z-50 grain-overlay opacity-[0.05]" />
        {children}
        {/* Contagem de acessos (anônima) e aviso de cookies: fora do admin, em todas as páginas */}
        {/* usePathname() em client component exige Suspense com Cache Components: sem isso o
            prerender das páginas (ex. /pedido/[orderId]) falha no build. */}
        <Suspense fallback={null}>
          <PageViewTracker />
          <CookieConsent />
        </Suspense>
      </body>
    </html>
  );
}
