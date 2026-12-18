import React, { useEffect, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";

export interface SeedSelectOption {
  value: string;
  label: string;
  sublabel?: string;
  badge?: string;
}

interface Props {
  value: string;
  options: SeedSelectOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  buttonClassName?: string;
  direction?: "down" | "up";
  align?: "left" | "right";
  compact?: boolean;
  header?: string;
}

export const SeedSelect: React.FC<Props> = ({
  value,
  options,
  onChange,
  placeholder = "请选择",
  className = "",
  buttonClassName = "",
  direction = "down",
  align = "left",
  compact = false,
  header,
}) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const current = options.find((o) => o.value === value);

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((p) => !p)}
        className={`w-full min-w-0 flex items-center justify-between gap-2 rounded-xl border transition-all text-left ${
          open
            ? "bg-white border-sky-400 shadow-[0_0_0_3px_rgba(56,189,248,0.14)]"
            : "bg-white/95 border-slate-200/90 hover:border-sky-300 hover:bg-sky-50/30 shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
        } ${compact ? "px-2.5 py-1.5 text-[11.5px]" : "px-3 py-2 text-xs"} ${buttonClassName}`}
      >
        <span className="truncate font-medium text-slate-800">
          {current ? current.label : placeholder}
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform duration-200 ${
            open ? "rotate-180 text-sky-500" : ""
          }`}
        />
      </button>

      {open ? (
        <div
          className={`absolute z-50 min-w-[200px] w-full rounded-2xl bg-white border border-slate-200/90 shadow-[0_20px_50px_-14px_rgba(15,23,42,0.18)] p-1.5 seed-pop-in ${
            direction === "up" ? "bottom-full mb-1.5" : "top-full mt-1.5"
          } ${align === "right" ? "right-0" : "left-0"}`}
        >
          {header ? (
            <div className="px-2.5 py-1.5 text-[11px] font-medium text-slate-400 border-b border-slate-100 mb-1">
              {header}
            </div>
          ) : null}
          <div className="max-h-60 overflow-y-auto space-y-0.5">
            {options.map((opt) => {
              const selected = opt.value === value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-left transition ${
                    selected
                      ? "bg-sky-50/90 text-slate-900 font-semibold"
                      : "text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[12px] truncate">{opt.label}</span>
                      {opt.badge ? (
                        <span className="text-[9.5px] px-1.5 py-0.2 rounded-md bg-slate-100 text-slate-500 font-medium shrink-0">
                          {opt.badge}
                        </span>
                      ) : null}
                    </div>
                    {opt.sublabel ? (
                      <div className="text-[10.5px] text-slate-400 truncate mt-0.5">{opt.sublabel}</div>
                    ) : null}
                  </div>
                  {selected ? <Check className="w-3.5 h-3.5 text-sky-600 shrink-0" /> : null}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
};
