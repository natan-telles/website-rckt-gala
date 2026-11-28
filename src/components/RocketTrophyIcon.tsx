import React, { useId } from 'react';

interface RocketTrophyIconProps {
  className?: string;
  color?: string;
}

// Emblema da marca: uma estatueta art déco — uma agulha facetada (o "foguete" virou
// uma torre/obelisco de premiação) sobre um pedestal escalonado, com raios finos ao fundo.
// Traço fino + facetas translúcidas para parecer metal esculpido, não ilustração.
export function RocketTrophyIcon({ className = 'w-10 h-14', color = 'currentColor' }: RocketTrophyIconProps) {
  const uid = useId().replace(/:/g, '');
  const gradFace = `rt-face-${uid}`;
  const gradShade = `rt-shade-${uid}`;
  const gradBase = `rt-base-${uid}`;

  // Raios do sunburst atrás da ponta (em leque, mais longos no centro)
  const rays = [-64, -48, -32, -16, 0, 16, 32, 48, 64].map((deg, i) => {
    const rad = (deg * Math.PI) / 180;
    const inner = 9;
    const outer = i === 4 ? 24 : Math.abs(deg) <= 32 ? 19 : 14;
    const cx = 32;
    const cy = 20;
    // Arredondado em 2 casas: evita diferença de ponto flutuante entre servidor e navegador (hydration)
    const r = (n: number) => Math.round(n * 100) / 100;
    return {
      x1: r(cx + Math.sin(rad) * inner),
      y1: r(cy - Math.cos(rad) * inner),
      x2: r(cx + Math.sin(rad) * outer),
      y2: r(cy - Math.cos(rad) * outer),
      o: i === 4 ? 0.9 : Math.abs(deg) <= 32 ? 0.6 : 0.35,
    };
  });

  return (
    <svg viewBox="0 0 64 96" fill="none" xmlns="http://www.w3.org/2000/svg" className={className} aria-hidden>
      <defs>
        <linearGradient id={gradFace} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#FFF4D6" stopOpacity="0.95" />
          <stop offset="0.45" stopColor={color} stopOpacity="0.85" />
          <stop offset="1" stopColor={color} stopOpacity="0.55" />
        </linearGradient>
        <linearGradient id={gradShade} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={color} stopOpacity="0.55" />
          <stop offset="1" stopColor={color} stopOpacity="0.18" />
        </linearGradient>
        <linearGradient id={gradBase} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor={color} stopOpacity="0.25" />
          <stop offset="0.5" stopColor="#FFF4D6" stopOpacity="0.7" />
          <stop offset="1" stopColor={color} stopOpacity="0.25" />
        </linearGradient>
      </defs>

      {/* Sunburst */}
      {rays.map((r, i) => (
        <line
          key={i}
          x1={r.x1}
          y1={r.y1}
          x2={r.x2}
          y2={r.y2}
          stroke={color}
          strokeOpacity={r.o}
          strokeWidth={i === 4 ? 1.1 : 0.8}
          strokeLinecap="round"
        />
      ))}

      {/* Agulha facetada: face iluminada (esq.) e face em sombra (dir.) */}
      <path d="M32 8 L25.5 56 L32 66 Z" fill={`url(#${gradFace})`} />
      <path d="M32 8 L38.5 56 L32 66 Z" fill={`url(#${gradShade})`} />
      <path d="M32 8 L25.5 56 L32 66 L38.5 56 Z" stroke={color} strokeWidth="0.9" strokeLinejoin="round" />
      <path d="M32 8 V66" stroke="#FFF4D6" strokeOpacity="0.55" strokeWidth="0.6" />

      {/* Lâminas laterais (asas estilizadas, como lascas de metal) */}
      <path d="M26.2 46 L19 64 L27.4 61.5 Z" fill={color} fillOpacity="0.28" stroke={color} strokeWidth="0.8" strokeLinejoin="round" />
      <path d="M37.8 46 L45 64 L36.6 61.5 Z" fill={color} fillOpacity="0.16" stroke={color} strokeWidth="0.8" strokeLinejoin="round" />

      {/* Haste e pedestal escalonado */}
      <path d="M30.5 66 H33.5 V70 H30.5 Z" fill={color} fillOpacity="0.5" stroke={color} strokeWidth="0.8" />
      <rect x="26" y="70" width="12" height="3.5" fill={`url(#${gradBase})`} stroke={color} strokeWidth="0.8" />
      <rect x="21.5" y="73.5" width="21" height="4.5" fill={color} fillOpacity="0.22" stroke={color} strokeWidth="0.8" />
      <rect x="16" y="78" width="32" height="6" rx="0.8" fill={`url(#${gradBase})`} stroke={color} strokeWidth="0.9" />

      {/* Linha de piso com reflexo */}
      <path d="M12 90 H52" stroke={color} strokeOpacity="0.5" strokeWidth="0.8" strokeLinecap="round" />
      <path d="M20 90 H44" stroke="#FFF4D6" strokeOpacity="0.5" strokeWidth="0.6" strokeLinecap="round" />
    </svg>
  );
}
