import React from "react";

interface SectionBand {
  id: string;
  label: string;
  start_sec: number;
  end_sec: number;
}

interface Props {
  peaks: number[];
  durationSec?: number;
  bpm?: number;
  sections?: SectionBand[];
  compact?: boolean;
}

export const WaveformCanvas: React.FC<Props> = ({
  peaks,
  durationSec = 0,
  bpm,
  sections = [],
  compact = false,
}) => {
  const rawBars =
    peaks.length > 0
      ? peaks
      : Array.from({ length: 72 }, (_, i) => 0.16 + Math.abs(Math.sin(i * 0.28)) * 0.52);

  // Downsample gently for crisp compact bars
  const step = Math.max(1, Math.floor(rawBars.length / (compact ? 64 : 96)));
  const bars = rawBars.filter((_, idx) => idx % step === 0);

  return (
    <div className="rounded-xl bg-blue-50/55 border border-blue-100/90 px-3 py-2.5 space-y-2">
      <div className="flex items-center justify-between text-[11px]">
        <div className="flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-seed-blue animate-pulse" />
          <span className="font-mono text-slate-500 uppercase tracking-wider text-[10px]">Audio DSP</span>
        </div>
        <div className="flex items-center gap-1.5 font-mono text-[10px]">
          {bpm ? (
            <span className="px-1.5 py-0.5 rounded-md bg-white border border-blue-100 text-seed-blue font-semibold">
              {Math.round(bpm)} BPM
            </span>
          ) : null}
          {durationSec > 0 ? (
            <span className="px-1.5 py-0.5 rounded-md bg-white/80 text-slate-500">
              {Math.floor(durationSec / 60)}:{String(Math.floor(durationSec % 60)).padStart(2, "0")}
            </span>
          ) : null}
        </div>
      </div>

      {!compact && sections.length > 0 && durationSec > 0 ? (
        <div className="flex gap-1 h-4">
          {sections.map((sec) => {
            const widthPct = Math.max(8, ((sec.end_sec - sec.start_sec) / durationSec) * 100);
            return (
              <div
                key={sec.id}
                style={{ width: `${widthPct}%` }}
                className="rounded px-1.5 bg-white/90 border border-blue-100 flex items-center text-[9px] font-mono text-seed-azure uppercase truncate"
                title={`${sec.label} (${sec.start_sec}s - ${sec.end_sec}s)`}
              >
                {sec.label}
              </div>
            );
          })}
        </div>
      ) : null}

      <div className={`${compact ? "h-9" : "h-12"} flex items-center gap-[2px]`}>
        {bars.map((v, idx) => {
          const pct = Math.max(12, Math.round(v * 100));
          return (
            <div
              key={idx}
              className="flex-1 rounded-full transition-all duration-300"
              style={{
                height: `${pct}%`,
                background: "linear-gradient(180deg, #0052FF 0%, #38BDF8 100%)",
                opacity: 0.35 + v * 0.65,
              }}
            />
          );
        })}
      </div>
    </div>
  );
};
