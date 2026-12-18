import React from "react";
import { interpolate } from "remotion";
import type { LyricLine, StylePalette, StyleTypography } from "../types/mv";

interface Props {
  lines: LyricLine[];
  currentTimeSec: number;
  typography?: StyleTypography;
  palette: StylePalette;
  layout: string;
  accentColor: string;
  energy: number;
}

export const KineticLyrics: React.FC<Props> = ({
  lines,
  currentTimeSec,
  typography,
  palette,
  layout,
  accentColor,
  energy,
}) => {
  const activeIndex = lines.findIndex(
    (line) => currentTimeSec >= line.start_sec && currentTimeSec <= line.end_sec,
  );
  if (activeIndex < 0) {
    return null;
  }

  const active = lines[activeIndex];
  const nextLine = lines[activeIndex + 1];
  const localProgress = Math.max(
    0,
    Math.min(1, (currentTimeSec - active.start_sec) / Math.max(0.25, active.end_sec - active.start_sec)),
  );
  const fadeIn = interpolate(localProgress, [0, 0.12], [0, 1], { extrapolateRight: "clamp" });
  const fadeOut = interpolate(localProgress, [0.88, 1], [1, 0], { extrapolateLeft: "clamp" });
  const opacity = Math.min(fadeIn, fadeOut);
  const riseY = interpolate(localProgress, [0, 0.15], [26, 0], { extrapolateRight: "clamp" });

  const styleKind = typography?.lyric_style || "kinetic";
  const fontFamily = typography?.font_family || "Inter, Noto Sans SC, sans-serif";
  const fontWeight = typography?.title_weight || 800;
  const textTransform = typography?.uppercase ? "uppercase" : "none";

  const containerPosition: React.CSSProperties =
    layout === "bottom_cinema"
      ? { bottom: 132, left: 80, right: 80, alignItems: "center", justifyContent: "flex-end" }
      : layout === "kinetic_split"
        ? { inset: 0, padding: "0 96px", alignItems: "flex-start", justifyContent: "center" }
        : { inset: 0, padding: "0 96px", alignItems: "center", justifyContent: "center" };

  const cardStyle: React.CSSProperties =
    styleKind === "neon_card"
      ? {
          padding: "24px 40px",
          borderRadius: 20,
          background: "rgba(9, 9, 14, 0.62)",
          border: `1px solid ${accentColor}88`,
          boxShadow: `0 0 42px ${accentColor}44`,
          backdropFilter: "blur(14px)",
        }
      : styleKind === "brutalist"
        ? {
            padding: "18px 34px",
            background: palette.background,
            borderLeft: `6px solid ${accentColor}`,
          }
        : {};

  return (
    <div
      style={{
        position: "absolute",
        display: "flex",
        flexDirection: "column",
        pointerEvents: "none",
        ...containerPosition,
      }}
    >
      <div
        style={{
          opacity,
          transform: `translateY(${riseY}px) scale(${1 + energy * 0.03})`,
          textAlign: layout === "kinetic_split" ? "left" : "center",
          maxWidth: "86%",
          ...cardStyle,
        }}
      >
        <div
          style={{
            fontFamily,
            fontWeight,
            fontSize: layout === "bottom_cinema" ? 42 : 66,
            lineHeight: 1.18,
            letterSpacing: styleKind === "minimal" ? "0.08em" : "-0.02em",
            color: palette.text,
            textTransform,
            textShadow: `0 8px 32px rgba(0,0,0,0.65), 0 0 28px ${accentColor}55`,
          }}
        >
          {active.text}
        </div>
        {nextLine && layout !== "bottom_cinema" ? (
          <div
            style={{
              marginTop: 18,
              fontFamily,
              fontSize: 24,
              fontWeight: 500,
              color: palette.text,
              opacity: 0.42,
              letterSpacing: "0.02em",
            }}
          >
            {nextLine.text}
          </div>
        ) : null}
      </div>
    </div>
  );
};
