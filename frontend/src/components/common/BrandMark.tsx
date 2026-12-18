import React from "react";

interface Props {
  size?: "sm" | "md" | "lg";
  className?: string;
}

export const BrandMark: React.FC<Props> = ({ size = "md", className = "" }) => {
  const iconDim = size === "lg" ? 30 : size === "sm" ? 20 : 24;
  const textCls =
    size === "lg"
      ? "text-[23px]"
      : size === "sm"
        ? "text-[15px]"
        : "text-[18px]";

  return (
    <span className={`inline-flex items-center gap-2 select-none ${className}`}>
      <svg
        width={iconDim}
        height={iconDim}
        viewBox="0 0 64 64"
        fill="none"
        className="shrink-0 drop-shadow-[0_4px_10px_rgba(2,132,199,0.28)]"
      >
        <defs>
          <linearGradient id="sonaraMarkBg" x1="6" y1="4" x2="58" y2="60" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#0052FF" />
            <stop offset="52%" stopColor="#0EA5E9" />
            <stop offset="100%" stopColor="#38BDF8" />
          </linearGradient>
        </defs>
        <rect x="4" y="4" width="56" height="56" rx="16" fill="url(#sonaraMarkBg)" />
        <circle cx="32" cy="32" r="19" stroke="white" strokeOpacity="0.25" strokeWidth="1.5" />
        <path
          d="M32 13C34.2 23.6 40.4 29.8 51 32C40.4 34.2 34.2 40.4 32 51C29.8 40.4 23.6 34.2 13 32C23.6 29.8 29.8 23.6 32 13Z"
          fill="white"
        />
        <circle cx="45" cy="19" r="2.5" fill="#E0F2FE" />
      </svg>
      <span className={`font-serif italic font-semibold tracking-tight text-slate-900 leading-none ${textCls}`}>
        Sonara
      </span>
    </span>
  );
};
