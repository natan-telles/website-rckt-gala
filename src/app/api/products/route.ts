import { NextResponse, connection } from 'next/server';
import { listPublicProducts } from '@/lib/products';
import type { PublicProduct } from '@/types/database';

export interface ProductsResponse {
  success: boolean;
  data?: PublicProduct[];
  error?: string;
}

// Rota pública: ingressos à venda (sem capacidade nem números de vendas)
export async function GET() {
  // Sempre em tempo de requisição: a disponibilidade muda a cada venda
  await connection();

  try {
    return NextResponse.json<ProductsResponse>({ success: true, data: await listPublicProducts() });
  } catch (err) {
    return NextResponse.json<ProductsResponse>(
      { success: false, error: err instanceof Error ? err.message : 'Erro ao carregar ingressos' },
      { status: 500 }
    );
  }
}
