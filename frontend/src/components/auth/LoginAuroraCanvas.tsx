import React, { useEffect, useRef } from "react";

interface StarMote {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  alpha: number;
  phase: number;
  isBokeh: boolean;
}

/**
 * Transparent 60fps Apple-Keynote-grade multi-strand harmonic silk waves,
 * luminous optical caustics & interactive crystal bokeh floating seamlessly
 * over the full-bleed liquid glass artwork on the same spatial plane as the inputs.
 */
export const LoginAuroraCanvas: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let animId = 0;
    let width = window.innerWidth;
    let height = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pointer = { x: width * 0.5, y: height * 0.5, tx: width * 0.5, ty: height * 0.5 };

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const motes: StarMote[] = Array.from({ length: 58 }, (_, i) => {
      const isBokeh = i % 10 === 0;
      return {
        x: ((i * 71.3) % 100) * 0.01 * width,
        y: ((i * 39.7) % 100) * 0.01 * height,
        vx: Math.sin(i * 1.53) * (isBokeh ? 0.22 : 0.34) || 0.14,
        vy: Math.cos(i * 2.11) * (isBokeh ? 0.18 : 0.26) || -0.12,
        r: isBokeh ? 22 + (i % 4) * 10 : 1.1 + (i % 4) * 0.85,
        alpha: isBokeh ? 0.16 : 0.36 + (i % 4) * 0.13,
        phase: i * 0.77,
        isBokeh,
      };
    });

    const onMove = (e: MouseEvent) => {
      pointer.tx = e.clientX;
      pointer.ty = e.clientY;
    };
    window.addEventListener("resize", resize);
    window.addEventListener("mousemove", onMove, { passive: true });

    let t = 0;
    const draw = () => {
      t += 0.011;
      pointer.x += (pointer.tx - pointer.x) * 0.055;
      pointer.y += (pointer.ty - pointer.y) * 0.055;
      const pxNorm = (pointer.x / Math.max(1, width) - 0.5) * 2;
      const pyNorm = (pointer.y / Math.max(1, height) - 0.5) * 2;

      ctx.clearRect(0, 0, width, height);

      // 1. Interactive soft optical prism glow following cursor
      const cursorHalo = ctx.createRadialGradient(pointer.x, pointer.y, 0, pointer.x, pointer.y, 320);
      cursorHalo.addColorStop(0, "rgba(255, 255, 255, 0.42)");
      cursorHalo.addColorStop(0.42, "rgba(56, 189, 248, 0.16)");
      cursorHalo.addColorStop(1, "rgba(56, 189, 248, 0)");
      ctx.fillStyle = cursorHalo;
      ctx.fillRect(0, 0, width, height);

      // 2. Sculptural Apple-style Multi-Strand Acoustic Silk Waves (14 fine convergent luminous threads)
      const strandCount = 14;
      const centerY = height * 0.53 + pyNorm * 20;
      for (let s = 0; s < strandCount; s++) {
        const ratio = s / (strandCount - 1); // 0..1
        const spread = (ratio - 0.5) * 2; // -1..1
        const phaseOffset = s * 0.24;
        const ampA = 46 + Math.abs(spread) * 58;
        const ampB = 26 + (1 - Math.abs(spread)) * 34;

        ctx.beginPath();
        for (let x = -20; x <= width + 20; x += 12) {
          const nx = x / Math.max(1, width);
          // Envelope pinches softly near edges and breathes across the center
          const env = 0.45 + 0.55 * Math.sin(nx * Math.PI);
          const y =
            centerY +
            spread * 52 * env +
            Math.sin(nx * 5.2 + t * 1.15 + phaseOffset - pxNorm * 0.4) * ampA * env +
            Math.cos(nx * 3.1 - t * 0.82 + phaseOffset * 0.7) * ampB * env;
          if (x === -20) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }

        const lineGrad = ctx.createLinearGradient(0, 0, width, 0);
        const alphaEdge = 0.08 + (1 - Math.abs(spread)) * 0.14;
        const alphaMid = 0.22 + (1 - Math.abs(spread)) * 0.42;
        if (s % 3 === 0) {
          lineGrad.addColorStop(0, `rgba(255, 255, 255, ${alphaEdge})`);
          lineGrad.addColorStop(0.5, `rgba(255, 255, 255, ${Math.min(0.85, alphaMid + 0.15)})`);
          lineGrad.addColorStop(1, `rgba(255, 255, 255, ${alphaEdge})`);
        } else if (s % 3 === 1) {
          lineGrad.addColorStop(0, `rgba(56, 189, 248, ${alphaEdge})`);
          lineGrad.addColorStop(0.5, `rgba(14, 165, 233, ${alphaMid})`);
          lineGrad.addColorStop(1, `rgba(56, 189, 248, ${alphaEdge})`);
        } else {
          lineGrad.addColorStop(0, `rgba(37, 99, 235, ${alphaEdge})`);
          lineGrad.addColorStop(0.5, `rgba(0, 82, 255, ${alphaMid * 0.85})`);
          lineGrad.addColorStop(1, `rgba(99, 102, 241, ${alphaEdge})`);
        }

        ctx.strokeStyle = lineGrad;
        ctx.lineWidth = s % 3 === 0 ? 1.55 : 1.1;
        ctx.stroke();
      }

      // 3. Ethereal Liquid Glass Bokeh Orbs & Twinkling Starlight Motes
      for (const m of motes) {
        m.x += m.vx;
        m.y += m.vy;
        if (m.x < -50) m.x = width + 50;
        if (m.x > width + 50) m.x = -50;
        if (m.y < -50) m.y = height + 50;
        if (m.y > height + 50) m.y = -50;

        const twinkle = 0.65 + 0.35 * Math.sin(t * 2.4 + m.phase);
        if (m.isBokeh) {
          const g = ctx.createRadialGradient(
            m.x - m.r * 0.28,
            m.y - m.r * 0.28,
            m.r * 0.08,
            m.x,
            m.y,
            m.r,
          );
          g.addColorStop(0, "rgba(255, 255, 255, 0.68)");
          g.addColorStop(0.52, `rgba(125, 211, 252, ${m.alpha * twinkle})`);
          g.addColorStop(1, "rgba(255, 255, 255, 0)");
          ctx.beginPath();
          ctx.arc(m.x, m.y, m.r, 0, Math.PI * 2);
          ctx.fillStyle = g;
          ctx.fill();
        } else {
          ctx.beginPath();
          ctx.arc(m.x, m.y, m.r * twinkle, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(255, 255, 255, ${Math.min(0.95, m.alpha * twinkle)})`;
          ctx.fill();
        }
      }

      animId = window.requestAnimationFrame(draw);
    };

    animId = window.requestAnimationFrame(draw);
    return () => {
      window.cancelAnimationFrame(animId);
      window.removeEventListener("resize", resize);
      window.removeEventListener("mousemove", onMove);
    };
  }, []);

  return <canvas ref={canvasRef} className="fixed inset-0 pointer-events-none z-10" aria-hidden="true" />;
};
