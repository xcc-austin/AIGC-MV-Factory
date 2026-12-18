import React from "react";
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from "remotion";

interface Props {
  cameraMotion: string;
  bass: number;
  energy: number;
  beatReactivity: number;
  cameraIntensity: number;
  children: React.ReactNode;
}

export const BeatPulseContainer: React.FC<Props> = ({
  cameraMotion,
  bass,
  energy,
  beatReactivity,
  cameraIntensity,
  children,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;

  let scale = 1.0 + bass * 0.06 * beatReactivity;
  let tx = 0;
  let ty = 0;
  let rot = 0;

  if (cameraMotion === "pulse_zoom") {
    scale = 1.02 + bass * 0.09 * beatReactivity;
  } else if (cameraMotion === "slow_pan") {
    scale = 1.08;
    tx = Math.sin(t * 0.45) * 28 * cameraIntensity;
    ty = Math.cos(t * 0.3) * 12 * cameraIntensity;
  } else if (cameraMotion === "orbit_drift") {
    scale = 1.06 + energy * 0.04 * beatReactivity;
    tx = Math.sin(t * 0.7) * 22 * cameraIntensity;
    ty = Math.cos(t * 0.6) * 18 * cameraIntensity;
    rot = Math.sin(t * 0.5) * 1.4 * cameraIntensity;
  } else if (cameraMotion === "beat_shake") {
    const kick = bass > 0.62 ? bass : 0;
    scale = 1.04 + kick * 0.1 * beatReactivity;
    tx = Math.sin(frame * 1.9) * kick * 14 * cameraIntensity;
    ty = Math.cos(frame * 2.3) * kick * 10 * cameraIntensity;
    rot = Math.sin(frame * 1.3) * kick * 1.1 * cameraIntensity;
  }

  return (
    <AbsoluteFill
      style={{
        transform: `translate3d(${tx}px, ${ty}px, 0) scale(${scale}) rotate(${rot}deg)`,
        transformOrigin: "center center",
      }}
    >
      {children}
    </AbsoluteFill>
  );
};
