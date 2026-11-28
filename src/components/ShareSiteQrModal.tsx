"use client";

import React, { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Copy, Check, Download } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import { Button } from "./ui/button";

interface ShareSiteQrModalProps {
  isOpen: boolean;
  onClose: () => void;
}

// QR Code do site para cartazes e stories
export function ShareSiteQrModal({ isOpen, onClose }: ShareSiteQrModalProps) {
  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-sm p-6 text-center">
        {isOpen && <ShareSiteQr />}
      </DialogContent>
    </Dialog>
  );
}

function ShareSiteQr() {
  // Só monta no cliente (o modal fechado não renderiza nada), então window existe
  const [url] = useState(() => `${window.location.origin}/?src=qr`);
  const [qrDataUrl, setQrDataUrl] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    QRCode.toDataURL(url, {
      width: 640,
      margin: 2,
      color: { dark: "#0E0B0C", light: "#F3ECE2" },
    })
      .then(setQrDataUrl)
      .catch((err) => console.error("Erro ao gerar QR Code:", err));
  }, [url]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // sem permissão de clipboard
    }
  };

  return (
    <>
      <DialogHeader className="items-center text-center mb-4">
        <span className="font-label text-[8px] text-[#C9A45C] block">
          Rocket Gala 26&apos;
        </span>
        <DialogTitle>Compartilhe o site</DialogTitle>
        <DialogDescription className="sr-only">
          QR Code e link do site da Rocket Gala para cartazes e stories.
        </DialogDescription>
      </DialogHeader>
      {qrDataUrl ? (
        <div className="inline-block p-3 bg-[#F3ECE2] rounded-lg [corner-shape:bevel] border border-[#C9A45C]">
          {/* eslint-disable-next-line @next/next/no-img-element -- data URL gerada localmente */}
          <img
            src={qrDataUrl}
            alt="QR Code para abrir o site da Rocket Gala"
            className="h-52 w-52"
          />
        </div>
      ) : (
        <div className="h-52 w-52 mx-auto bg-[#2A1A1C] animate-pulse" />
      )}
      <p className="text-[10px] text-[#B8ADA0] mt-4 break-all">{url}</p>
      <div className="grid grid-cols-2 gap-2 mt-4">
        <Button
          variant="outline"
          size="sm"
          onClick={handleCopy}
          className="gap-1.5"
        >
          {copied ? (
            <Check className="size-3.5" />
          ) : (
            <Copy className="size-3.5" />
          )}
          {copied ? "Copiado" : "Copiar link"}
        </Button>
        <Button variant="gold" size="sm" asChild className="gap-1.5">
          <a href={qrDataUrl} download="qr-rocket-gala.png">
            <Download className="size-3.5" />
            Baixar QR
          </a>
        </Button>
      </div>
    </>
  );
}
