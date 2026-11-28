'use client';

import React, { useEffect, useRef } from 'react';

interface GoldDustProps {
  className?: string;
  /** Quantidade de partículas (reduzida automaticamente no celular) */
  count?: number;
}

interface Particle {
  x: number;
  y: number;
  r: number;
  vy: number;
  vx: number;
  phase: number;
  speed: number;
}

// Poeira dourada flutuando dentro do feixe do holofote (canvas 2D, leve o bastante
// para rodar no celular). O brilho é mais forte perto do centro do cone de luz.
export function GoldDust({ className = '', count = 160 }: GoldDustProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const isSmall = window.innerWidth < 768;
    const total = reduceMotion ? 0 : isSmall ? Math.round(count * 0.45) : count;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    let width = 0;
    let height = 0;
    let particles: Particle[] = [];
    let raf = 0;
    let running = false;
    let last = performance.now();

    const spawn = (p?: Particle): Particle => {
      const base = p ?? ({} as Particle);
      base.x = Math.random() * width;
      base.y = p ? height + 10 : Math.random() * height;
      base.r = 0.8 + Math.random() * 2.2;
      base.vy = -(4 + Math.random() * 14); // sobe devagar, como poeira na luz
      base.vx = (Math.random() - 0.5) * 6;
      base.phase = Math.random() * Math.PI * 2;
      base.speed = 0.4 + Math.random() * 1.2;
      return base;
    };

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      width = rect.width;
      height = rect.height;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      particles = Array.from({ length: total }, () => spawn());
    };

    // Cone do holofote: estreito no topo (centro), largo embaixo
    const coneFactor = (x: number, y: number) => {
      const t = y / height;
      const half = width * (0.06 + 0.42 * t);
      const d = Math.abs(x - width / 2);
      return Math.max(0, 1 - d / half);
    };

    const draw = (now: number) => {
      if (!running) return;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      ctx.clearRect(0, 0, width, height);

      for (const p of particles) {
        p.phase += dt * p.speed;
        p.x += (p.vx + Math.sin(p.phase) * 6) * dt;
        p.y += p.vy * dt;
        if (p.y < -10 || p.x < -10 || p.x > width + 10) spawn(p);

        const light = coneFactor(p.x, p.y);
        if (light <= 0) continue;
        const twinkle = 0.55 + 0.45 * Math.sin(p.phase * 2.3);
        const alpha = Math.min(1, light * twinkle * 1.1);
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(232, 200, 120, ${alpha.toFixed(3)})`;
        ctx.fill();
        if (p.r > 1.8 && light > 0.5) {
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r * 3, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(201, 164, 92, ${(alpha * 0.18).toFixed(3)})`;
          ctx.fill();
        }
      }
      raf = requestAnimationFrame(draw);
    };

    const start = () => {
      if (running || total === 0) return;
      running = true;
      last = performance.now();
      raf = requestAnimationFrame(draw);
    };
    const stop = () => {
      running = false;
      cancelAnimationFrame(raf);
    };

    resize();
    // Só anima enquanto está na tela (economiza bateria)
    const observer = new IntersectionObserver(([entry]) => (entry.isIntersecting ? start() : stop()), { threshold: 0.05 });
    observer.observe(canvas);
    window.addEventListener('resize', resize);

    return () => {
      stop();
      observer.disconnect();
      window.removeEventListener('resize', resize);
    };
  }, [count]);

  return <canvas ref={canvasRef} className={`pointer-events-none ${className}`} aria-hidden />;
}
