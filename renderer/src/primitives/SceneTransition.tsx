import React from "react";
import { AbsoluteFill, interpolate } from "remotion";

interface Props {
  type: string;
  frame: number;
  durationInFrames: number;
  children: React.ReactNode;
}

export const SceneTransition: React.FC<Props> = ({ type, frame, durationInFrames, children }) => {
  const introFrames = Math.min(14, Math.floor(durationInFrames / 3));
  const progress = interpolate(frame, [0, Math.max(1, introFrames)], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  if (type === "flash_cut") {
    const flash = interpolate(frame, [0, 6], [0.75, 0], { extrapolateRight: "clamp" });
    return (
      <AbsoluteFill>
        {children}
        {flash > 0.01 ? <AbsoluteFill style={{ backgroundColor: "#FFFFFF", opacity: flash, pointerEvents: "none" }} /> : null}
      </AbsoluteFill>
    );
  }

  if (type === "zoom_blur") {
    const scale = interpolate(progress, [0, 1], [1.14, 1]);
    return (
      <AbsoluteFill style={{ opacity: progress, transform: `scale(${scale})` }}>
        {children}
      </AbsoluteFill>
    );
  }

  if (type === "glitch") {
    const offset = frame < 8 ? Math.sin(frame * 11) * 18 : 0;
    return (
      <AbsoluteFill style={{ transform: `translateX(${offset}px)` }}>
        {children}
      </AbsoluteFill>
    );
  }

  if (type === "wipe") {
    const clip = interpolate(progress, [0, 1], [100, 0]);
    return (
      <AbsoluteFill style={{ clipPath: `inset(0 ${clip}% 0 0)` }}>
        {children}
      </AbsoluteFill>
    );
  }

  return <AbsoluteFill style={{ opacity: progress }}>{children}</AbsoluteFill>;
};
