export interface AuthStatus {
  authenticated: boolean;
  username: string | null;
}

export interface UploadReference {
  id: string;
  filename: string;
  media_type: string;
  kind: "audio" | "image" | "lyrics" | string;
  size_bytes: number;
  content_url: string;
}

export interface AudioPreviewMeta {
  upload_id: string;
  filename: string;
  duration_sec: number;
  sample_rate: number;
  bpm: number;
  waveform_peaks: number[];
  sections: Array<{ id: string; label: string; start_sec: number; end_sec: number; avg_energy: number }>;
}

export type ReasoningEffort = "low" | "medium" | "high" | "xhigh";

export interface ModelItem {
  id: string;
  label: string;
  tags: string[];
  live?: boolean;
  provider?: string;
  source?: "user" | "system" | string;
  vendor?: string;
  connection_type?: "relay" | "official" | string;
  connection_label?: string;
  endpoint_host?: string;
}

export interface LLMProviderModels {
  id: string;
  user_provider_id?: string;
  vendor?: string;
  source?: "user" | "system" | string;
  is_default?: boolean;
  display_name: string;
  configured: boolean;
  connection_type?: "relay" | "official" | string;
  connection_label?: string;
  endpoint_host?: string;
  default_model: string;
  models: ModelItem[];
}

export interface VendorPreset {
  vendor: string;
  name: string;
  category: "official" | "relay" | string;
  description: string;
  default_base_url: string;
  protocol: "openai_compatible" | "openai_responses" | "anthropic" | "openai_image" | string;
  capability: "llm" | "image" | "both" | string;
  key_placeholder: string;
  docs_url: string;
  default_model: string;
  models: ModelItem[];
}

export interface UserProvider {
  id: string;
  provider_key: string;
  vendor: string;
  display_name: string;
  protocol: "openai_compatible" | "openai_responses" | "anthropic" | "openai_image" | string;
  capability: "llm" | "image" | "both" | string;
  base_url: string;
  endpoint_host: string;
  connection_type: "official" | "relay" | string;
  connection_label: string;
  has_api_key: boolean;
  api_key_masked: string;
  default_model: string;
  models: ModelItem[];
  enabled: boolean;
  is_default: boolean;
  last_synced_at: string | null;
  last_test_status: "untested" | "ok" | "error" | string;
  last_test_message: string;
  created_at: string | null;
  updated_at: string | null;
}

export interface UserProviderTestResult {
  ok: boolean;
  latency_ms: number;
  model_count: number;
  message: string;
  provider: UserProvider;
}

export interface ModelCatalog {
  synced_at: number;
  live_synced: boolean;
  default_provider: string;
  default_model: string;
  default_review_provider: string;
  default_review_model: string;
  default_image_model: string;
  llm_providers: LLMProviderModels[];
  image_models: ModelItem[];
}

export interface StylePalette {
  background: string;
  primary: string;
  secondary: string;
  accent: string;
  text: string;
}

export interface StyleTypography {
  font_family: string;
  lyric_style: string;
  title_weight: number;
  uppercase: boolean;
}

export interface StyleMotionConfig {
  beat_reactivity: number;
  camera_motion: number;
  visual_density: number;
  transition_style: string;
  shader_mood: string;
  spectrum_enabled: boolean;
  particles_enabled: boolean;
}

export interface StyleProfileInput {
  name: string;
  description: string;
  visual_prompt: string;
  negative_prompt: string;
  render_mode: "pure_code" | "hybrid_image";
  aspect_ratio: "16:9" | "9:16" | "1:1";
  fps: 24 | 30 | 60;
  palette: StylePalette;
  typography: StyleTypography;
  motion_config: StyleMotionConfig;
  code_directives: string;
  reference_image_ids: string[];
  is_favorite: boolean;
}

export interface StyleProfile extends StyleProfileInput {
  id: string;
  created_at: string;
  updated_at: string;
}

export interface GeneratedImage {
  id: string;
  operation: string;
  prompt: string;
  revised_prompt: string;
  model: string;
  size: string;
  quality: string;
  output_format: string;
  content_url: string;
  session_id: string | null;
  created_at: string;
}

export interface ImageSession {
  id: string;
  title: string;
  image_count: number;
  preview_image_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface TimelineKeyframe {
  time_sec: number;
  timecode?: string;
  visual_moment: string;
  lyric_cue?: string;
}

export interface TimelineSceneDraft {
  scene_id: string;
  section_label: string;
  title: string;
  start_sec: number;
  end_sec: number;
  timecode_range?: string;
  lyric_range?: string;
  visual_design: string;
  keyframes?: TimelineKeyframe[];
  transition_in?: string;
  transition_out?: string;
  camera_motion?: string;
  lyric_design?: string;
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

export interface MVJob {
  id: string;
  title: string;
  artist: string;
  audio_upload_id: string;
  audio_url: string;
  lyrics_text: string;
  style_profile_id: string | null;
  style_snapshot: Partial<StyleProfileInput>;
  provider_name: string;
  model_name: string;
  review_provider_name?: string;
  review_model_name?: string;
  image_model_name?: string;
  selected_skills?: string[];
  status: string;
  stage_progress: number;
  current_message: string;
  error_message: string;
  qa_attempts?: number;
  cancelled?: boolean;
  audio_blueprint: {
    duration_sec?: number;
    bpm?: number;
    beat_times?: number[];
    waveform_peaks?: number[];
    sections?: Array<{ id: string; label: string; start_sec: number; end_sec: number; avg_energy: number }>;
    lyrics?: Array<{ start_sec: number; end_sec: number; text: string }>;
  };
  storyboard: {
    concept_summary?: string;
    art_direction?: string;
    scenes?: ScenePlan[];
  };
  generated_assets: Array<{ scene_id: string; image_id: string; content_url: string; prompt: string; model?: string }>;
  generated_code_files: Array<{ scene_id: string; filename: string; rel_path: string; code: string }>;
  skills_used?: Array<{ agent: string; skill: string; version: string; hash: string; reason: string }>;
  qa_report: { passed?: boolean; summary?: string; issues?: string[] };
  output_video_url: string | null;
  preview_still_urls: string[];
  stage_logs: Array<{ ts: string; stage: string; progress: number; message: string }>;
  created_at: string;
  updated_at: string;
}

export interface AgentSkill {
  name: string;
  version: string;
  category: string;
  badge?: string;
  description: string;
  body?: string;
  content_hash: string;
  source: "agent_skill" | "builtin" | "custom" | string;
  enabled: boolean;
  filename?: string;
  location?: string;
}

export interface AgentQuestion {
  id: string;
  question: string;
  options: string[];
  allow_custom?: boolean;
}

export interface ProposedMVPlan {
  title?: string;
  artist?: string;
  duration_sec?: number;
  song_confirmed?: boolean;
  story_confirmed?: boolean;
  song_version?: string;
  song_genre?: string;
  song_theme?: string;
  song_story?: string;
  chorus_hook?: string;
  synced_lyrics_lrc?: string;
  style_name?: string;
  visual_prompt?: string;
  render_mode?: "pure_code" | "hybrid_image";
  aspect_ratio?: "16:9" | "9:16" | "1:1";
  fps?: 24 | 30 | 60;
  lyric_style?: string;
  motion_style?: string;
  palette?: StylePalette;
  beat_reactivity?: number;
  scenes_outline?: string[];
  timeline_storyboard?: TimelineSceneDraft[];
}

export interface AgentToolTrace {
  tool: string;
  label: string;
  result: string;
  ok?: boolean;
}

export interface RequirementCheckItem {
  id: string;
  label: string;
  status: "pending" | "in_progress" | "done" | string;
  detail?: string;
}

export interface AgentChatMessage {
  role: "user" | "assistant";
  content: string;
  ts: string;
  phase?: string;
  reasoning?: string;
  tool_traces?: AgentToolTrace[];
  thinking_steps?: string[];
  thinking_duration_sec?: number;
  requirements_checklist?: RequirementCheckItem[];
  skills?: string[];
  questions?: AgentQuestion[];
  skills_loaded?: Array<{ agent?: string; skill: string; version: string; reason: string }>;
  job_id?: string;
}

export interface AgentContextMeta {
  estimated_tokens: number;
  budget_tokens: number;
  usage_percent: number;
  total_messages: number;
  active_messages: number;
  compacted_messages: number;
  has_checkpoint: boolean;
  checkpoint_preview?: string;
  memory_facts_count: number;
  can_compact: boolean;
}

export interface AgentActiveRun {
  run_id: string;
  session_id: string;
  title: string;
  model_name: string;
  status: "running" | "completed" | "error" | string;
  started_at: string;
  elapsed_sec: number;
  active_tool?: { tool: string; label: string } | null;
  tool_count: number;
  reasoning_chars: number;
  text_chars: number;
  text_preview?: string;
}

export interface AgentSession {
  id: string;
  title: string;
  phase: "chatting" | "interviewing" | "awaiting_confirmation" | "launched" | string;
  audio_upload_id: string | null;
  lyrics_text: string;
  selected_skills: string[];
  provider_name: string;
  model_name: string;
  review_provider_name: string;
  review_model_name: string;
  image_model_name: string;
  messages: AgentChatMessage[];
  pending_questions: AgentQuestion[];
  proposed_plan: ProposedMVPlan;
  context_meta?: AgentContextMeta;
  active_run?: AgentActiveRun | null;
  skills_loaded: Array<{ agent?: string; skill: string; version: string; reason: string }>;
  launched_job_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface SystemStatus {
  runtime: string;
  queue_dispatch_mode: string;
  redis: { status: string; version?: string; url?: string; error?: string };
  rabbitmq: {
    status: string;
    error?: string;
    queues: Record<string, { messages: number; consumers: number }>;
  };
  providers: Record<string, { display_name: string; configured: boolean; capabilities: string[] }>;
  model_options: Array<{ id: string; label: string; default_model: string }>;
  model_catalog?: ModelCatalog;
  image_provider_configured: boolean;
  image_models: string[];
  agent_skills?: AgentSkill[];
}
