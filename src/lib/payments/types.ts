// Contrato comum dos gateways de pagamento. Para adicionar um gateway,
// basta implementar esta interface e registrá-la em ./index.ts.

export interface CreateCheckoutInput {
  orderId: string;
  amountCents: number;
  description: string;
  /** pix (QR no site) ou card (checkout hospedado do gateway). Default: pix */
  paymentMethod?: 'pix' | 'card';
  /** Parcelas máximas no cartão (juros por conta do comprador) */
  maxInstallments?: number;
  expiresInMinutes: number;
  customer: {
    name: string;
    email: string;
    phone: string;
  };
  redirectUrl: string;
  webhookUrl: string;
}

// Checkout hospedado (checkoutUrl) ou Pix direto no site (pixCode)
export interface CreateCheckoutResult {
  checkoutUrl: string | null;
  pixCode: string | null;
  providerRef: string | null;
}

// Identificação de um pagamento recebida via webhook, URL de retorno ou polling.
// Nunca é confiável por si só: sempre passa por verifyPayment.
export interface PaymentReference {
  orderId: string | null; // nosso orders.id, quando o gateway informa
  transactionId: string;
  providerRef: string | null;
  receiptUrl: string | null;
  captureMethod: string | null;
}

// Resultado consultado direto na API do gateway (fonte da verdade)
export interface VerifiedPayment {
  paid: boolean;
  orderId: string | null;
  amountCents: number;
  paidAmountCents: number;
  captureMethod: string | null;
  /** true quando o gateway estornou ou houve chargeback: o pedido deixa de valer */
  reversed?: boolean;
  /** Status bruto do gateway, para log */
  rawStatus?: string | null;
}

export interface WebhookRequest {
  body: unknown;
  headers: Headers;
  searchParams: URLSearchParams;
}

export interface PaymentProvider {
  name: string;
  createCheckout(input: CreateCheckoutInput): Promise<CreateCheckoutResult>;
  verifyPayment(ref: PaymentReference): Promise<VerifiedPayment>;
  /** Cancela uma cobrança ainda não paga (troca de Pix por cartão e vice-versa). Melhor esforço. */
  cancelCheckout?(input: { providerRef: string; paymentMethod: 'pix' | 'card' }): Promise<void>;
  isAuthenticWebhook?(req: WebhookRequest): boolean;
  // null = notificação que não é de pagamento (ignorada)
  parseWebhook(req: WebhookRequest): PaymentReference | null;
  parseReturnParams(params: URLSearchParams): PaymentReference | null;
}
