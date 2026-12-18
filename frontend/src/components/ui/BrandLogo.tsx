import React, { useId } from "react";

interface BrandLogoProps {
  size?: "sm" | "md" | "lg";
  showWordmark?: boolean;
  isDark?: boolean;
}

export const BrandLogo: React.FC<BrandLogoProps> = ({
  size = "md",
  showWordmark = true,
}) => {
  const gradientId = useId();
  const iconDims = size === "lg" ? "h-11 w-11" : size === "sm" ? "h-8 w-8" : "h-9 w-9";
  const textSize = size === "lg" ? "text-2xl" : size === "sm" ? "text-sm" : "text-base";

  return (
    <div className="inline-flex select-none items-center gap-2.5">
      <div
        className={`${iconDims} relative flex shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-primary via-primary to-info p-[1.5px] shadow-glow`}
      >
        <div className="flex h-full w-full items-center justify-center rounded-[10px] bg-background">
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" aria-hidden="true">
            <path
              d="M8.5 7.5L4 12l4.5 4.5M15.5 7.5L20 12l-4.5 4.5M13.5 5.5L10.5 18.5"
              stroke={`url(#${gradientId})`}
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <defs>
              <linearGradient id={gradientId} x1="4" y1="6" x2="20" y2="18" gradientUnits="userSpaceOnUse">
                <stop stopColor="var(--primary)" />
                <stop offset="1" stopColor="var(--info)" />
              </linearGradient>
            </defs>
          </svg>
        </div>
      </div>
      {showWordmark && (
        <div className="flex items-baseline gap-1.5">
          <span className={`font-extrabold tracking-tight text-foreground ${textSize}`}>
            Codz
          </span>
          {size === "lg" && (
            <span className="rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-primary">
              Studio
            </span>
          )}
        </div>
      )}
    </div>
  );
};
