import type { Metadata } from 'next';
import { Suspense } from 'react';
import { Loader2 } from 'lucide-react';
import { VotingFlow } from '@/components/VotingFlow';
import { AWARDS, BRAND } from '@/lib/event';

export const metadata: Metadata = {
  title: `${AWARDS.title} · Votação · ${BRAND.title}`,
  description: `${AWARDS.heading} Votação online da premiação da ${BRAND.name} até ${AWARDS.closesShort}.`,
};

// Votação da premiação: /votar (cédula gravada pela rota /api/votacao)
export default function VotingPage() {
  return (
    <main className="min-h-screen flex items-center justify-center p-4 py-12">
      <Suspense fallback={<Loader2 className="w-6 h-6 animate-spin text-[#C9A45C]" />}>
        <VotingFlow />
      </Suspense>
    </main>
  );
}
