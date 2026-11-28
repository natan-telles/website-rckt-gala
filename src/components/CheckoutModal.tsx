"use client";

import React, { useState } from "react";
import { ArrowRight, Loader2, Users } from "lucide-react";
import type { PublicProduct } from "@/types/database";
import { formatPrice } from "@/lib/payments/format";
import { ACCESS_LABELS, MAX_AGE, MIN_AGE } from "@/lib/event";
import { savingsCents } from "@/lib/products";
import { PixPayment, PixData } from "./PixPayment";
import { RocketTrophyIcon } from "./RocketTrophyIcon";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Label } from "./ui/label";

interface CheckoutModalProps {
  product: PublicProduct | null;
  onClose: () => void;
}

type Step = "form" | "pix";

function formatPhone(raw: string) {
  let value = raw.replace(/\D/g, "");
  if (value.length > 11) value = value.slice(0, 11);
  if (value.length > 6)
    return `(${value.slice(0, 2)}) ${value.slice(2, 7)}-${value.slice(7)}`;
  if (value.length > 2) return `(${value.slice(0, 2)}) ${value.slice(2)}`;
  if (value.length > 0) return `(${value}`;
  return value;
}

// Checkout em duas etapas: dados do comprador (+ nomes dos convidados) → Pix na tela.
// O formulário é remontado a cada produto (key), então o estado começa limpo.
export function CheckoutModal({ product, onClose }: CheckoutModalProps) {
  return (
    <Dialog open={Boolean(product)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="max-w-md p-0 gap-0"
        aria-describedby={undefined}
      >
        {product && <CheckoutForm key={product.id} product={product} />}
      </DialogContent>
    </Dialog>
  );
}

function readSource() {
  if (typeof window === "undefined") return "direct";
  const params = new URLSearchParams(window.location.search);
  return (
    params.get("utm_source") ||
    params.get("source") ||
    params.get("src") ||
    "direct"
  );
}

function CheckoutForm({ product }: { product: PublicProduct }) {
  const [step, setStep] = useState<Step>("form");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [age, setAge] = useState("");
  const [instagram, setInstagram] = useState("");
  // Convidados além do comprador (a promoção de 3 pede mais 2 nomes)
  const [guests, setGuests] = useState<string[]>(() =>
    Array.from({ length: Math.max(0, product.quantity - 1) }, () => ""),
  );
  const [source] = useState(readSource);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pix, setPix] = useState<PixData | null>(null);
  const [orderId, setOrderId] = useState<string | null>(null);
  const [simulated, setSimulated] = useState(false);

  const quantity = product.quantity;
  const isGroup = quantity > 1;

  const savings = savingsCents(product);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const cleanPhone = phone.replace(/\D/g, "");
    if (name.trim().length < 3) return setError("Informe seu nome completo.");
    if (cleanPhone.length < 10)
      return setError("Informe um WhatsApp válido com DDD.");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()))
      return setError("Informe um e-mail válido.");
    const attendeeNames = isGroup
      ? [name.trim(), ...guests.map((g) => g.trim())]
      : [name.trim()];
    if (attendeeNames.some((g) => g.length < 3))
      return setError(
        "Informe o nome completo de cada convidado (vai para a lista do check-in).",
      );

    setLoading(true);
    try {
      const res = await fetch("/api/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          productId: product.id,
          buyerName: name.trim(),
          phone: cleanPhone,
          email: email.trim(),
          attendeeNames,
          age: age ? parseInt(age, 10) : null,
          instagram: instagram.trim() || null,
          source,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success)
        throw new Error(json.error || "Não foi possível criar o pedido.");

      setOrderId(json.data.orderId);
      setSimulated(Boolean(json.simulated));
      if (json.data.pix) {
        setPix(json.data.pix);
        setStep("pix");
        return;
      }
      if (json.data.checkoutUrl) {
        window.location.href = json.data.checkoutUrl;
        return;
      }
      throw new Error("O gateway não devolveu um Pix. Tente novamente.");
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Falha de conexão. Tente novamente.",
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      {/* Cabeçalho: produto escolhido */}
      <DialogHeader className="px-6 pt-6 pb-5 border-b border-[#C9A45C]/30 gap-0">
        <div className="flex items-center gap-2 mb-3">
          <RocketTrophyIcon className="w-4 h-6" color="#C9A45C" />
          <span className="font-label text-[8px] text-[#C9A45C]">
            Rocket Gala 26&apos; · Ingressos
          </span>
        </div>
        <DialogTitle className="pr-8">{product.name}</DialogTitle>
        <DialogDescription className="text-[11px] mt-1">
          {product.description}
        </DialogDescription>
        <div className="flex items-end justify-between mt-4">
          <span className="font-label text-[8px] text-[#B8ADA0]">
            {ACCESS_LABELS[product.access].events}
          </span>
          <span className="text-right">
            <strong className="block font-display text-2xl text-[#C9A45C] leading-none">
              {formatPrice(product.price_cents)}
            </strong>
            {savings && (
              <span className="block text-[9px] text-[#B8ADA0] mt-1">
                economia de {formatPrice(savings)}
                {isGroup
                  ? ` · ${formatPrice(Math.round(product.price_cents / quantity))} por pessoa`
                  : ""}
              </span>
            )}
          </span>
        </div>
      </DialogHeader>

      <div className="px-6 py-6">
        {error && (
          <div className="mb-4 p-3 bg-[#3D0A10]/60 border border-[#B3121F]/60 text-[#F3ECE2] text-xs">
            {error}
          </div>
        )}

        {step === "form" && (
          <form onSubmit={handleSubmit} className="space-y-4 text-xs">
            <div>
              <Label className="text-[#B8ADA0] mb-1.5">Seu nome completo</Label>
              <Input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Como está no seu documento"
                autoFocus
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Label className="text-[#B8ADA0] mb-1.5">WhatsApp</Label>
                <Input
                  type="tel"
                  required
                  value={phone}
                  onChange={(e) => setPhone(formatPhone(e.target.value))}
                  placeholder="(12) 99999-9999"
                />
              </div>
              <div>
                <Label className="text-[#B8ADA0] mb-1.5">
                  E-mail (recebe o ingresso)
                </Label>
                <Input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="seu@email.com"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label className="text-[#B8ADA0] mb-1.5">
                  Idade (opcional)
                </Label>
                <Input
                  type="number"
                  min={MIN_AGE ?? 1}
                  max={MAX_AGE}
                  value={age}
                  onChange={(e) => setAge(e.target.value)}
                  placeholder="Ex: 16"
                />
              </div>
              <div>
                <Label className="text-[#B8ADA0] mb-1.5">
                  Instagram (opcional)
                </Label>
                <Input
                  type="text"
                  value={instagram}
                  onChange={(e) => setInstagram(e.target.value)}
                  placeholder="@user"
                />
              </div>
            </div>

            {isGroup && (
              <div className="gala-frame--thin p-4 bg-[#0E0B0C]/60">
                <div className="flex items-center gap-2 mb-3">
                  <Users className="w-3.5 h-3.5 text-[#C9A45C]" />
                  <span className="font-label text-[8px] text-[#C9A45C]">
                    Quem vai usar os {quantity} ingressos
                  </span>
                </div>
                <p className="text-[10px] text-[#B8ADA0] mb-3 leading-relaxed">
                  Cada ingresso sai no nome de uma pessoa e entra na lista do
                  check-in. O primeiro é o seu.
                </p>
                <div className="space-y-2">
                  <Input
                    type="text"
                    value={name}
                    readOnly
                    placeholder="Convidado 1: você (preencha seu nome acima)"
                    className="opacity-70"
                  />
                  {guests.map((guest, i) => (
                    <Input
                      key={i}
                      type="text"
                      required
                      value={guest}
                      onChange={(e) =>
                        setGuests((current) =>
                          current.map((g, j) => (j === i ? e.target.value : g)),
                        )
                      }
                      placeholder={`Nome completo do convidado ${i + 2}`}
                    />
                  ))}
                </div>
              </div>
            )}

            <div className="pt-2">
              <Button
                type="submit"
                size="lg"
                disabled={loading}
                className="w-full"
              >
                {loading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Gerando seu Pix...</span>
                  </>
                ) : (
                  <>
                    <span>
                      Pagar {formatPrice(product.price_cents)} via Pix
                    </span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </Button>
              <p className="font-label text-[8px] text-[#7A6F66] text-center mt-3">
                Pix válido por 30 minutos · ingresso chega no e-mail
              </p>
            </div>
          </form>
        )}

        {step === "pix" && pix && (
          <>
            {simulated && (
              <p className="mb-4 text-[10px] text-[#C9A45C] border border-[#C9A45C]/40 p-2.5 leading-relaxed">
                Modo de demonstração: o Supabase ainda não está configurado,
                então este Pix é fictício.
              </p>
            )}
            <PixPayment
              pix={pix}
              onExpired={() => {
                setPix(null);
                setStep("form");
              }}
            />
            {orderId && !simulated && (
              <p className="mt-5 text-[10px] text-[#7A6F66] text-center leading-relaxed">
                Fechou a página sem querer? Volte pelo link{" "}
                <a
                  href={`/pedido/${orderId}`}
                  className="text-[#C9A45C] underline"
                >
                  do seu pedido
                </a>{" "}
                ou use &ldquo;Meus ingressos&rdquo; com seu e-mail.
              </p>
            )}
          </>
        )}
      </div>
    </>
  );
}
