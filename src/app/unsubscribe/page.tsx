import Link from 'next/link';

export default function UnsubscribePage() {
  return (
    <main className="min-h-screen bg-[#0E0B0C] text-[#F3ECE2] flex items-center justify-center p-4">
      <div className="max-w-md w-full bg-[#160F10] border border-[#C9A45C]/60 p-8 text-center space-y-6">
        <span className="font-label text-[8px] text-[#C9A45C] block">Preferências de e-mail</span>
        <h1 className="font-display text-2xl">Inscrição cancelada</h1>
        <p className="text-sm text-[#B8ADA0] leading-loose font-light">
          Você não receberá mais comunicados promocionais da <strong className="text-[#F3ECE2]">Rocket Gala</strong>. E-mails com ingressos de compras já feitas continuam sendo entregues.
        </p>
        <div className="pt-4 border-t border-[#2A1A1C]">
          <Link href="/" className="font-label text-[8px] text-[#C9A45C] hover:underline">
            &larr; Voltar para a página inicial
          </Link>
        </div>
      </div>
    </main>
  );
}
