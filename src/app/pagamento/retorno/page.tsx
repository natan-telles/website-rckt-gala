import { Suspense } from 'react';
import { Loader2 } from 'lucide-react';
import { PaymentReturn } from '@/components/PaymentReturn';

export default function PaymentReturnPage() {
  return (
    <main className="min-h-screen flex items-center justify-center p-4">
      <Suspense fallback={<Loader2 className="w-6 h-6 animate-spin text-[#C9A45C]" />}>
        <PaymentReturn />
      </Suspense>
    </main>
  );
}
