export interface StylePalette {
  background: string;
  primary: string;
  secondary: string;
  accent: string;
  text: string;
}

export interface StyleTypography {
  font_family?: string;
  lyric_style?: string;
  title_weight?: number;
  uppercase?: boolean;
}

export interface StyleMotionConfig {
  beat_reactivity?: number;
  camera_motion?: number;
  visual_density?: number;
  transition_style?: string;
  shader_mood?: string;
  spectrum_enabled?: boolean;
  particles_enabled?: boolean;
}

export interface MVStyleSnapshot {
  name: string;
  visual_prompt: string;
  render_mode: "pure_code" | "hybrid_image";
  aspect_ratio: "16:9" | "9:16" | "1:1";
  fps: number;
  palette: StylePalette;
  typography: StyleTypography;
  motion_config: StyleMotionConfig;
}

export interface LyricLine {
  start_sec: number;
  end_sec: number;
  text: string;
}

export interface AudioSection {
  id: string;
  label: string;
  start_sec: number;
  end_sec: number;
  avg_energy: number;
  peak_energy: number;
}

export interface AudioBlueprint {
  duration_sec: number;
  sample_rate: number;
  bpm: number;
  beat_times: number[];
  downbeat_times: number[];
  energy_curve: number[];
  bass_curve: number[];
  high_curve: number[];
  waveform_peaks: number[];
  sections: AudioSection[];
  lyrics: LyricLine[];
}

export interface TimelineKeyframe {
  time_sec: number;
  timecode?: string;
  visual_moment: string;
  lyric_cue?: string;
}

export interface ScenePlan {
  scene_id: string;
  section_label: string;
  title: string;
  start_sec: number;
  end_sec: number;
  visual_concept: string;
  background_mode: string;
  image_prompt: string;
  lyric_layout: string;
  camera_motion: string;
  transition_in: string;
  transition_out?: string;
  keyframes?: TimelineKeyframe[];
  accent_color: string;
}

export interface SceneComponentProps {
  scene: ScenePlan;
  blueprint: AudioBlueprint;
  style: MVStyleSnapshot;
  sceneStartFrame: number;
  sceneDurationInFrames: number;
}

export interface MVJobCompositionProps extends Record<string, unknown> {
  jobId: string;
  title: string;
  artist: string;
  fps: number;
  aspectRatio: "16:9" | "9:16" | "1:1";
  durationInFrames: number;
  audioPublicPath?: string;
  blueprint: AudioBlueprint;
  style: MVStyleSnapshot;
}
