import type { NextRequest } from 'next/server';

// Localização aproximada que a Vercel já calcula pelo IP e entrega em headers.
// O IP em si nunca é gravado: só país, UF e cidade, e só com consentimento de cookies.
export interface ApproxGeo {
  country: string | null;
  /** UF em ISO 3166-2 (ex.: SP) */
  region: string | null;
  city: string | null;
}

const MAX_LEN = 80;

function readHeader(req: NextRequest, name: string): string | null {
  const raw = req.headers.get(name);
  if (!raw) return null;
  // A cidade chega URL-encoded ("S%C3%A3o%20Paulo")
  let value = raw;
  try {
    value = decodeURIComponent(raw);
  } catch {
    // mantém o valor cru quando não é um encoding válido
  }
  return value.trim().slice(0, MAX_LEN) || null;
}

/** Geo dos headers da Vercel; fora dela (dev local) tudo vem null. */
export function geoFromHeaders(req: NextRequest): ApproxGeo {
  return {
    country: readHeader(req, 'x-vercel-ip-country'),
    region: readHeader(req, 'x-vercel-ip-country-region'),
    city: readHeader(req, 'x-vercel-ip-city'),
  };
}

export const EMPTY_GEO: ApproxGeo = { country: null, region: null, city: null };

/** Nome por extenso das 27 UFs, para o ranking "Por estado" do painel */
export const BR_STATES: Record<string, string> = {
  AC: 'Acre',
  AL: 'Alagoas',
  AP: 'Amapá',
  AM: 'Amazonas',
  BA: 'Bahia',
  CE: 'Ceará',
  DF: 'Distrito Federal',
  ES: 'Espírito Santo',
  GO: 'Goiás',
  MA: 'Maranhão',
  MT: 'Mato Grosso',
  MS: 'Mato Grosso do Sul',
  MG: 'Minas Gerais',
  PA: 'Pará',
  PB: 'Paraíba',
  PR: 'Paraná',
  PE: 'Pernambuco',
  PI: 'Piauí',
  RJ: 'Rio de Janeiro',
  RN: 'Rio Grande do Norte',
  RS: 'Rio Grande do Sul',
  RO: 'Rondônia',
  RR: 'Roraima',
  SC: 'Santa Catarina',
  SP: 'São Paulo',
  SE: 'Sergipe',
  TO: 'Tocantins',
};
