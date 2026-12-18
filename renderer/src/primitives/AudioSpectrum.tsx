import React from "react";
import { useCurrentFrame } from "remotion";

interface Props {
  bass: number;
  energy: number;
  high: number;
  accentColor: string;
  secondaryColor: string;
  enabled?: boolean;
}

export const AudioSpectrum: React.FC<Props> = ({
  bass,
  energy,
  high,
  accentColor,
  secondaryColor,
  enabled = true,
}) => {
  const frame = useCurrentFrame();
  if (!enabled) {
    return null;
  }

  const barCount = 48;
  return (
    <div
      style={{
        position: "absolute",
        left: 64,
        right: 64,
        bottom: 42,
        height: 68,
        display: "flex",
        alignItems: "flex-end",
        justifyContent: "space-between",
        gap: 6,
        pointerEvents: "none",
      }}
    >
      {Array.from({ length: barCount }).map((_, idx) => {
        const distFromCenter = Math.abs(idx - barCount / 2) / (barCount / 2);
        const wave = Math.abs(Math.sin(frame * 0.22 + idx * 0.45));
        const band = distFromCenter < 0.35 ? bass : distFromCenter < 0.7 ? energy : high;
        const heightPct = Math.max(8, Math.min(100, (band * 72 + wave * 28) * (1.05 - distFromCenter * 0.35)));
        return (
          <div
            key={idx}
            style={{
              flex: 1,
              height: `${heightPct}%`,
              borderRadius: 999,
              background: `linear-gradient(180deg, ${accentColor} 0%, ${secondaryColor}AA 100%)`,
              boxShadow: `0 0 12px ${accentColor}66`,
              opacity: 0.72,
            }}
          />
        );
      })}
    </div>
  );
};
