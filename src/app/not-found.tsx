import Link from 'next/link';
import { RocketTrophyIcon } from '@/components/RocketTrophyIcon';
import { BRAND } from '@/lib/event';

export default function NotFound() {
  return (
    <main className="min-h-screen flex items-center justify-center p-4">
      <div className="gala-frame bg-[#160F10] max-w-sm w-full p-8 text-center shadow-2xl">
        <RocketTrophyIcon className="w-8 h-12 mx-auto mb-4" color="#C9A45C" />
        <span className="font-label text-[8px] text-[#C9A45C] block mb-3">{BRAND.title}</span>
        <h1 className="font-display text-2xl mb-2">Esta porta não leva a lugar nenhum</h1>
        <p className="font-script text-2xl text-[#C9A45C] mb-4">Página não encontrada.</p>
        <p className="text-xs text-[#B8ADA0] leading-loose font-light mb-6">
          O link pode estar errado ou o pedido já não existe. Se você comprou um ingresso, use &ldquo;Meus ingressos&rdquo; na página inicial.
        </p>
        <Link href="/" className="btn-gold inline-block px-6 py-3 text-[9px]">
          Voltar ao início
        </Link>
      </div>
    </main>
  );
}
