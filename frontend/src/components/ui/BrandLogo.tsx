import React from "react";

interface BrandLogoProps {
  size?: "sm" | "md" | "lg";
  showWordmark?: boolean;
  isDark?: boolean;
}

export const BrandLogo: React.FC<BrandLogoProps> = ({
  size = "md",
  showWordmark = true,
  isDark = true,
}) => {
  const iconDims = size === "lg" ? "h-10 w-10" : size === "sm" ? "h-7 w-7" : "h-8 w-8";
  const textSize = size === "lg" ? "text-xl" : size === "sm" ? "text-sm" : "text-[15px]";

  return (
    <div className="inline-flex items-center gap-2.5 select-none">
      <div
        className={`${iconDims} relative flex items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 via-violet-500 to-cyan-400 p-[1px] shadow-glow shrink-0`}
      >
        <div className="flex h-full w-full items-center justify-center rounded-[11px] bg-[#0b0e15]">
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none">
            <path
              d="M8.5 7.5L4 12l4.5 4.5"
              stroke="url(#codzGrad)"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M15.5 7.5L20 12l-4.5 4.5"
              stroke="url(#codzGrad)"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M13.5 5.5L10.5 18.5"
              stroke="#22d3ee"
              strokeWidth="2"
              strokeLinecap="round"
            />
            <defs>
              <linearGradient id="codzGrad" x1="4" y1="6" x2="20" y2="18" gradientUnits="userSpaceOnUse">
                <stop stopColor="#818cf8" />
                <stop offset="1" stopColor="#22d3ee" />
              </linearGradient>
            </defs>
          </svg>
        </div>
      </div>
      {showWordmark && (
        <div className="flex items-baseline gap-1.5">
          <span
            className={`font-bold tracking-tight ${textSize} ${
              isDark ? "text-white" : "text-slate-900"
            }`}
          >
            Codz
          </span>
          {size === "lg" && (
            <span className="rounded-full border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-indigo-300">
              Studio
            </span>
          )}
        </div>
      )}
    </div>
  );
};
