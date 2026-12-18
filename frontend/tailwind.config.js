/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        seed: {
          bg: "#F6F9FF",
          surface: "#FFFFFF",
          ice: "#EFF5FF",
          border: "#E3ECFA",
          blue: "#0052FF",
          azure: "#2563EB",
          sky: "#0EA5E9",
          ink: "#0F172A",
          muted: "#64748B",
        },
      },
      fontFamily: {
        sans: ["Inter", "-apple-system", "BlinkMacSystemFont", "PingFang SC", "Noto Sans SC", "sans-serif"],
        mono: ["JetBrains Mono", "SFMono-Regular", "Menlo", "monospace"],
      },
      boxShadow: {
        "seed-sm": "0 4px 16px -6px rgba(37, 99, 235, 0.12), 0 1px 2px rgba(15, 23, 42, 0.04)",
        "seed-md": "0 12px 34px -14px rgba(37, 99, 235, 0.18), 0 2px 6px rgba(15, 23, 42, 0.04)",
        "seed-btn": "0 10px 26px -8px rgba(0, 82, 255, 0.45)",
      },
    },
  },
  plugins: [],
};
