import React, { useState } from "react";
import { ArrowRight, Eye, EyeOff, Loader2, Lock, User } from "lucide-react";
import { LoginAuroraCanvas } from "@/components/auth/LoginAuroraCanvas";
import { BrandMark } from "@/components/common/BrandMark";

interface Props {
  loginUser: string;
  loginPass: string;
  loginErr: string;
  loggingIn: boolean;
  onChangeUser: (v: string) => void;
  onChangePass: (v: string) => void;
  onSubmit: (e: React.FormEvent) => void;
}

export const LoginShowcasePage: React.FC<Props> = ({
  loginUser,
  loginPass,
  loginErr,
  loggingIn,
  onChangeUser,
  onChangePass,
  onSubmit,
}) => {
  const [showPass, setShowPass] = useState(false);

  return (
    <div className="min-h-screen relative flex flex-col justify-between overflow-hidden bg-[#eaf4ff]">
      {/* Layer 1: Full-Bleed Sculptural Crystal Liquid Glass Artwork with Slow Cinema Drift */}
      <div className="fixed inset-0 z-0 overflow-hidden">
        <img
          src="/assets/login-hero.png"
          alt=""
          className="w-full h-full object-cover sonara-crystal-bg select-none opacity-85"
        />
        {/* Delicate luminous atmospheric depth — keeps glass sculpture crisp while softening edges */}
        <div
          className="absolute inset-0"
          style={{
            background:
              "radial-gradient(circle at 50% 48%, rgba(255,255,255,0.42) 0%, rgba(240,249,255,0.22) 48%, rgba(219,234,254,0.34) 100%)",
          }}
        />
      </div>

      {/* Layer 2: 60fps Apple-Style Multi-Strand Luminous Silk Waves & Bokeh (Same Spatial World!) */}
      <LoginAuroraCanvas />

      {/* Minimal Floating Top Bar */}
      <header className="relative z-20 px-7 sm:px-10 pt-7 flex items-center justify-between">
        <BrandMark size="md" />
        <div className="hidden sm:inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full apple-glass-capsule text-[11px] font-medium text-sky-900/80">
          <span className="w-1.5 h-1.5 rounded-full bg-[#0052FF] animate-pulse" />
          AI MUSIC CINEMA
        </div>
      </header>

      {/* Layer 3: Boxless Spatial Apple VisionOS Login — Inputs & Brand Float Directly Inside the Live Animation */}
      <main className="relative z-20 flex-1 flex flex-col items-center justify-center px-5 py-8">
        <div className="w-full max-w-[348px] flex flex-col items-center space-y-7 seed-step-in">
          {/* Floating Editorial Emblem & Headline (Zero outer box!) */}
          <div className="text-center space-y-3">
            <div className="inline-flex items-center justify-center w-14 h-14 rounded-[20px] apple-glass-capsule mb-1">
              <svg width="32" height="32" viewBox="0 0 64 64" fill="none">
                <defs>
                  <linearGradient id="loginGlassMark" x1="6" y1="4" x2="58" y2="60" gradientUnits="userSpaceOnUse">
                    <stop offset="0%" stopColor="#0052FF" />
                    <stop offset="52%" stopColor="#0EA5E9" />
                    <stop offset="100%" stopColor="#38BDF8" />
                  </linearGradient>
                </defs>
                <rect x="4" y="4" width="56" height="56" rx="16" fill="url(#loginGlassMark)" />
                <circle cx="32" cy="32" r="19" stroke="white" strokeOpacity="0.28" strokeWidth="1.5" />
                <path
                  d="M32 13C34.2 23.6 40.4 29.8 51 32C40.4 34.2 34.2 40.4 32 51C29.8 40.4 23.6 34.2 13 32C23.6 29.8 29.8 23.6 32 13Z"
                  fill="white"
                />
                <circle cx="45" cy="19" r="2.5" fill="#E0F2FE" />
              </svg>
            </div>

            <h1 className="font-serif italic text-[42px] font-semibold tracking-tight text-slate-900 leading-none drop-shadow-[0_2px_18px_rgba(255,255,255,0.9)]">
              Sonara
            </h1>
            <p className="text-[13.5px] font-medium text-slate-700/90 tracking-wide drop-shadow-[0_1px_12px_rgba(255,255,255,0.95)]">
              让每一段旋律，流淌成电影感光影
            </p>
          </div>

          {/* Floating Transparent Apple Liquid Glass Capsules (Directly in the Animated Field!) */}
          <form onSubmit={onSubmit} noValidate className="w-full space-y-3.5">
            {/* Username Glass Capsule */}
            <div className="apple-glass-capsule rounded-full flex items-center px-4 h-[50px]">
              <User className="w-4 h-4 text-slate-600/80 shrink-0 mr-3" />
              <input
                value={loginUser}
                onChange={(e) => onChangeUser(e.target.value)}
                placeholder="账号"
                aria-label="账号"
                className="apple-glass-input flex-1 min-w-0 bg-transparent text-[13.5px] font-medium text-slate-900 placeholder:text-slate-500/80 focus:outline-none"
                autoComplete="username"
              />
            </div>

            {/* Password Glass Capsule */}
            <div className="apple-glass-capsule rounded-full flex items-center pl-4 pr-3 h-[50px]">
              <Lock className="w-4 h-4 text-slate-600/80 shrink-0 mr-3" />
              <input
                type={showPass ? "text" : "password"}
                value={loginPass}
                onChange={(e) => onChangePass(e.target.value)}
                placeholder="密码"
                aria-label="密码"
                className="apple-glass-input flex-1 min-w-0 bg-transparent text-[13.5px] font-medium text-slate-900 placeholder:text-slate-500/80 focus:outline-none"
                autoComplete="current-password"
              />
              <button
                type="button"
                onClick={() => setShowPass((p) => !p)}
                className="p-1.5 rounded-full text-slate-600/75 hover:text-slate-900 hover:bg-white/40 transition shrink-0"
                title={showPass ? "隐藏密码" : "显示密码"}
              >
                {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>

            {loginErr ? (
              <div className="apple-glass-capsule rounded-2xl px-4 py-2 text-center text-[11.5px] font-medium text-rose-600 border-rose-200/80">
                {loginErr}
              </div>
            ) : null}

            {/* Luminous Apple Liquid Cobalt Glass CTA Capsule */}
            <button
              type="submit"
              disabled={loggingIn}
              className="apple-glass-cta w-full h-[50px] rounded-full text-[13.5px] font-semibold flex items-center justify-center gap-2 mt-1"
            >
              {loggingIn ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <>
                  <span>进入 Sonara</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>
        </div>
      </main>

      {/* Ultra-Subtle Floating Bottom Signature */}
      <footer className="relative z-20 pb-6 flex justify-center">
        <div className="inline-flex items-center gap-3 px-4 py-1.5 rounded-full apple-glass-capsule text-[11px] font-medium text-slate-700/80">
          <span>导演对话</span>
          <span className="w-1 h-1 rounded-full bg-sky-500/70" />
          <span>风格定制</span>
          <span className="w-1 h-1 rounded-full bg-sky-500/70" />
          <span>实时渲染</span>
        </div>
      </footer>
    </div>
  );
};
