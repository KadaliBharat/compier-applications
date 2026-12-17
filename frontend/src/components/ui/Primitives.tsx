import React, { useEffect } from "react";
import { X } from "lucide-react";

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "ghost" | "emerald" | "danger";
  size?: "xs" | "sm" | "md";
}

export const Button: React.FC<ButtonProps> = ({
  variant = "secondary",
  size = "sm",
  className = "",
  children,
  ...rest
}) => {
  const sizes = {
    xs: "px-2.5 py-1 text-[11px] rounded-lg gap-1",
    sm: "px-3 py-1.5 text-xs rounded-xl gap-1.5",
    md: "px-4 py-2.5 text-sm rounded-xl gap-2",
  }[size];

  const variants = {
    primary:
      "bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-500 hover:to-violet-500 text-white font-semibold shadow-glow border border-indigo-400/20 active:scale-[0.98]",
    emerald:
      "bg-gradient-to-r from-emerald-600 to-teal-500 hover:from-emerald-500 hover:to-teal-400 text-white font-semibold shadow-emerald-glow border border-emerald-400/20 active:scale-[0.98]",
    secondary:
      "bg-white/[0.04] hover:bg-white/[0.08] text-slate-200 border border-white/10 font-medium active:scale-[0.98]",
    ghost:
      "bg-transparent hover:bg-white/[0.06] text-slate-300 hover:text-white font-medium",
    danger:
      "bg-rose-600/90 hover:bg-rose-500 text-white font-semibold border border-rose-400/20 active:scale-[0.98]",
  }[variant];

  return (
    <button
      {...rest}
      className={`inline-flex items-center justify-center transition-all duration-150 disabled:opacity-50 disabled:pointer-events-none ${sizes} ${variants} ${className}`}
    >
      {children}
    </button>
  );
};

export const Badge: React.FC<{
  tone?: "indigo" | "emerald" | "amber" | "rose" | "cyan" | "slate";
  children: React.ReactNode;
  className?: string;
}> = ({ tone = "slate", children, className = "" }) => {
  const tones = {
    indigo: "bg-indigo-500/15 text-indigo-300 border-indigo-500/30",
    emerald: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
    amber: "bg-amber-500/15 text-amber-300 border-amber-500/30",
    rose: "bg-rose-500/15 text-rose-300 border-rose-500/30",
    cyan: "bg-cyan-500/15 text-cyan-300 border-cyan-500/30",
    slate: "bg-white/[0.06] text-slate-300 border-white/10",
  }[tone];

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${tones} ${className}`}
    >
      {children}
    </span>
  );
};

export const SurfaceCard: React.FC<{
  children: React.ReactNode;
  className?: string;
  hover?: boolean;
}> = ({ children, className = "", hover = false }) => (
  <div
    className={`rounded-2xl border border-white/[0.08] bg-[#0f131d]/90 backdrop-blur-md shadow-xl ${
      hover
        ? "transition-all duration-200 hover:-translate-y-0.5 hover:border-indigo-500/30 hover:shadow-glow"
        : ""
    } ${className}`}
  >
    {children}
  </div>
);

export const Skeleton: React.FC<{ className?: string }> = ({ className = "" }) => (
  <div className={`animate-pulse rounded-xl bg-white/[0.06] ${className}`} />
);

export const ModalShell: React.FC<{
  isOpen: boolean;
  onClose: () => void;
  title?: string;
  maxWidth?: string;
  children: React.ReactNode;
}> = ({ isOpen, onClose, title, maxWidth = "max-w-md", children }) => {
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 animate-fade-in"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`relative w-full ${maxWidth} rounded-2xl border border-white/10 bg-[#0f131d] p-6 shadow-2xl animate-scale-in`}
      >
        {title && (
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-base font-semibold text-white tracking-tight">{title}</h3>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1 text-slate-400 hover:bg-white/[0.08] hover:text-white transition"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}
        {children}
      </div>
    </div>
  );
};

export const Avatar: React.FC<{
  name: string;
  src?: string | null;
  size?: "xs" | "sm" | "md" | "lg";
}> = ({ name, src, size = "sm" }) => {
  const dims = {
    xs: "h-6 w-6 text-[10px]",
    sm: "h-7 w-7 text-[11px]",
    md: "h-10 w-10 text-xs",
    lg: "h-16 w-16 text-xl",
  }[size];

  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || "")
    .join("") || "C";

  if (src) {
    return (
      <img
        src={src}
        alt={name}
        className={`${dims} rounded-full object-cover ring-2 ring-indigo-500/30 shrink-0`}
      />
    );
  }

  return (
    <div
      className={`${dims} rounded-full bg-gradient-to-br from-indigo-500 via-violet-500 to-cyan-400 flex items-center justify-center font-bold text-white ring-2 ring-white/10 shrink-0`}
    >
      {initials}
    </div>
  );
};

export function evaluatePasswordStrength(pw: string): {
  score: 0 | 1 | 2 | 3 | 4;
  label: string;
  color: string;
} {
  if (!pw) return { score: 0, label: "", color: "bg-slate-700" };
  let score = 0;
  if (pw.length >= 8) score++;
  if (pw.length >= 12) score++;
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) score++;
  if (/[0-9]/.test(pw) && /[^A-Za-z0-9]/.test(pw)) score++;
  const clamped = Math.min(4, Math.max(1, score)) as 1 | 2 | 3 | 4;
  const map = {
    1: { label: "Weak", color: "bg-rose-500" },
    2: { label: "Fair", color: "bg-amber-500" },
    3: { label: "Good", color: "bg-cyan-400" },
    4: { label: "Strong", color: "bg-emerald-500" },
  }[clamped];
  return { score: clamped, ...map };
}
