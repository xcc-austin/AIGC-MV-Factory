import React from "react";
import { AbsoluteFill, Img, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import type { StylePalette } from "../types/mv";

interface Props {
  mode: string;
  palette: StylePalette;
  bass: number;
  energy: number;
  high: number;
  shaderMood?: string;
  density?: number;
  imageSrc?: string;
}

export const AudioReactiveBackground: React.FC<Props> = ({
  mode,
  palette,
  bass,
  energy,
  high,
  density = 0.65,
  imageSrc,
}) => {
  const frame = useCurrentFrame();
  const { width, height, fps } = useVideoConfig();
  const t = frame / fps;

  const orb1X = 50 + Math.sin(t * 0.7) * 24;
  const orb1Y = 42 + Math.cos(t * 0.5) * 18;
  const orb2X = 50 + Math.cos(t * 0.6) * 28;
  const orb2Y = 60 + Math.sin(t * 0.8) * 16;
  const glowScale = 1 + bass * 0.35;

  const particleCount = Math.max(12, Math.round(44 * density));
  const ringCount = Math.max(4, Math.round(9 * density));

  return (
    <AbsoluteFill style={{ backgroundColor: palette.background, overflow: "hidden" }}>
      {/* Optional Hybrid AI Image Backdrop with Ken Burns & Beat Bloom */}
      {Boolean(imageSrc) ? (
        <AbsoluteFill>
          <Img
            src={staticFile(imageSrc!)}
            style={{
              width: "100%",
              height: "100%",
              objectFit: "cover",
              transform: `scale(${1.06 + Math.sin(t * 0.35) * 0.04 + bass * 0.04}) translate(${Math.sin(t * 0.25) * 14}px, ${Math.cos(t * 0.2) * 10}px)`,
              filter: `brightness(${0.72 + energy * 0.22}) contrast(1.08) saturate(${1.05 + high * 0.25})`,
            }}
          />
          <AbsoluteFill
            style={{
              background: `radial-gradient(circle at ${orb1X}% ${orb1Y}%, ${palette.primary}44 0%, ${palette.background}CC 72%)`,
            }}
          />
        </AbsoluteFill>
      ) : (
        /* Procedural Aurora Shader-like Backdrop */
        <AbsoluteFill
          style={{
            background: `
              radial-gradient(circle at ${orb1X}% ${orb1Y}%, ${palette.primary}${Math.round(55 + bass * 60)
                .toString(16)
                .padStart(2, "0")} 0%, transparent ${Math.round(48 * glowScale)}%),
              radial-gradient(circle at ${orb2X}% ${orb2Y}%, ${palette.secondary}${Math.round(45 + energy * 55)
                .toString(16)
                .padStart(2, "0")} 0%, transparent ${Math.round(46 * glowScale)}%),
              radial-gradient(circle at 50% 90%, ${palette.accent}33 0%, transparent 55%),
              linear-gradient(160deg, ${palette.background} 0%, #050508 100%)
            `,
          }}
        />
      )}

      {/* Subtle architectural perspective grid */}
      <svg
        width={width}
        height={height}
        style={{ position: "absolute", inset: 0, opacity: 0.14 + high * 0.12 }}
      >
        <defs>
          <pattern id="mvGrid" width="72" height="72" patternUnits="userSpaceOnUse">
            <path d="M 72 0 L 0 0 0 72" fill="none" stroke={palette.text} strokeWidth="0.6" strokeOpacity="0.28" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#mvGrid)" />
      </svg>

      {/* Geometric Audio-Reactive Rings */}
      {(mode === "geometric_code" || mode === "shader_code") && (
        <svg width={width} height={height} style={{ position: "absolute", inset: 0 }}>
          {Array.from({ length: ringCount }).map((_, idx) => {
            const radius = 90 + idx * 62 + bass * (24 + idx * 5);
            const rot = (idx % 2 === 0 ? 1 : -1) * (t * (10 + idx * 4));
            return (
              <circle
                key={idx}
                cx={width / 2}
                cy={height / 2}
                r={radius}
                fill="none"
                stroke={idx % 2 === 0 ? palette.primary : palette.secondary}
                strokeWidth={1.2 + energy * 1.4}
                strokeOpacity={Math.max(0.08, 0.36 - idx * 0.03)}
                strokeDasharray={`${16 + idx * 10} ${12 + idx * 6}`}
                transform={`rotate(${rot} ${width / 2} ${height / 2})`}
              />
            );
          })}
        </svg>
      )}

      {/* Deterministic Particle Field */}
      {(mode === "particles_code" || mode === "hybrid_ai_image") && (
        <svg width={width} height={height} style={{ position: "absolute", inset: 0 }}>
          {Array.from({ length: particleCount }).map((_, i) => {
            const seed = (i + 1) * 1.6180339;
            const px = ((Math.sin(seed * 12.9898) * 0.5 + 0.5) * width + Math.sin(t * 0.9 + seed * 4) * 48 + width) % width;
            const py = ((Math.cos(seed * 78.233) * 0.5 + 0.5) * height - t * (28 + (i % 5) * 10) + height * 10) % height;
            const r = 1.6 + (i % 4) * 1.1 + high * 2.5;
            const color = i % 3 === 0 ? palette.accent : i % 2 === 0 ? palette.secondary : palette.primary;
            return (
              <circle
                key={i}
                cx={px}
                cy={py}
                r={r}
                fill={color}
                fillOpacity={0.35 + energy * 0.5}
              />
            );
          })}
        </svg>
      )}

      {/* Cinematic Vignette */}
      <AbsoluteFill
        style={{
          background: "radial-gradient(ellipse at center, transparent 42%, rgba(0,0,0,0.72) 100%)",
          pointerEvents: "none",
        }}
      />
    </AbsoluteFill>
  );
};
