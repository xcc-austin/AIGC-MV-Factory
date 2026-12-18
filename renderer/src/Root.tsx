import React from "react";
import { Composition } from "remotion";
import { ActiveJobComposition } from "./generated/activeJob";
import type { MVJobCompositionProps } from "./types/mv";

const defaultProps: MVJobCompositionProps = {
  jobId: "preview",
  title: "AIGC MV Factory Preview",
  artist: "Studio",
  fps: 30,
  aspectRatio: "16:9",
  durationInFrames: 180,
  blueprint: {
    duration_sec: 6,
    sample_rate: 22050,
    bpm: 120,
    beat_times: [0, 0.5, 1, 1.5, 2],
    downbeat_times: [0, 2],
    energy_curve: Array.from({ length: 60 }, (_, i) => 0.4 + Math.sin(i * 0.3) * 0.3),
    bass_curve: Array.from({ length: 60 }, (_, i) => 0.5 + Math.cos(i * 0.4) * 0.4),
    high_curve: Array.from({ length: 60 }, () => 0.45),
    waveform_peaks: Array.from({ length: 160 }, () => 0.5),
    sections: [],
    lyrics: [{ start_sec: 0, end_sec: 6, text: "AIGC MV Factory Ready" }],
  },
  style: {
    name: "Default Preview",
    visual_prompt: "Minimalist luminous studio",
    render_mode: "pure_code",
    aspect_ratio: "16:9",
    fps: 30,
    palette: {
      background: "#09090B",
      primary: "#8B5CF6",
      secondary: "#06B6D4",
      accent: "#F59E0B",
      text: "#F8FAFC",
    },
    typography: { lyric_style: "kinetic", title_weight: 800 },
    motion_config: { beat_reactivity: 0.75, camera_motion: 0.6, visual_density: 0.65 },
  },
};

function dimensionsFor(aspectRatio: string): { width: number; height: number } {
  if (aspectRatio === "9:16") {
    return { width: 1080, height: 1920 };
  }
  if (aspectRatio === "1:1") {
    return { width: 1080, height: 1080 };
  }
  return { width: 1920, height: 1080 };
}

export const RemotionRoot: React.FC = () => {
  return (
    <Composition
      id="MVFactoryMain"
      component={ActiveJobComposition}
      durationInFrames={180}
      fps={30}
      width={1920}
      height={1080}
      defaultProps={defaultProps}
      calculateMetadata={async ({ props }) => {
        const dims = dimensionsFor(String(props.aspectRatio || "16:9"));
        return {
          fps: Number(props.fps || 30),
          durationInFrames: Math.max(30, Number(props.durationInFrames || 180)),
          width: dims.width,
          height: dims.height,
        };
      }}
    />
  );
};
