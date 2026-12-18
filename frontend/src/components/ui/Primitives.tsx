import React, { useEffect, useId } from "react";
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
    xs: "min-h-7 px-2.5 py-1 text-[11px] rounded-lg gap-1",
    sm: "min-h-8 px-3 py-1.5 text-xs rounded-xl gap-1.5",
    md: "min-h-10 px-4 py-2.5 text-sm rounded-xl gap-2",
  }[size];

  const variants = {
    primary:
      "bg-gradient-to-r from-primary to-info text-primary-foreground font-semibold shadow-glow border border-primary/30 hover:brightness-110 active:scale-[0.98]",
    emerald:
      "bg-gradient-to-r from-success to-info text-success-foreground font-semibold shadow-emerald-glow border border-success/30 hover:brightness-110 active:scale-[0.98]",
    secondary:
      "bg-muted/70 hover:bg-accent text-foreground border border-border font-medium active:scale-[0.98]",
    ghost:
      "bg-transparent hover:bg-accent text-muted-foreground hover:text-accent-foreground font-medium",
    danger:
      "bg-destructive hover:bg-destructive/90 text-destructive-foreground font-semibold border border-destructive/30 active:scale-[0.98]",
  }[variant];

  return (
    <button
      {...rest}
      className={`inline-flex shrink-0 items-center justify-center whitespace-nowrap transition-all duration-150 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:opacity-50 disabled:pointer-events-none ${sizes} ${variants} ${className}`}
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
    indigo: "bg-primary/15 text-primary border-primary/30",
    emerald: "bg-success/15 text-success border-success/30",
    amber: "bg-warning/15 text-warning border-warning/30",
    rose: "bg-destructive/15 text-destructive border-destructive/30",
    cyan: "bg-info/15 text-info border-info/30",
    slate: "bg-muted text-muted-foreground border-border",
  }[tone];

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tracking-tight ${tones} ${className}`}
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
    className={`rounded-2xl border border-border bg-card/95 text-card-foreground shadow-xl shadow-background/20 ${
      hover
        ? "transition-all duration-200 hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-glow"
        : ""
    } ${className}`}
  >
    {children}
  </div>
);

export const Skeleton: React.FC<{ className?: string }> = ({ className = "" }) => (
  <div aria-hidden="true" className={`animate-pulse rounded-xl bg-muted ${className}`} />
);

export const ModalShell: React.FC<{
  isOpen: boolean;
  onClose: () => void;
  title?: string;
  maxWidth?: string;
  children: React.ReactNode;
}> = ({ isOpen, onClose, title, maxWidth = "max-w-md", children }) => {
  const titleId = useId();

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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/85 backdrop-blur-sm p-4 animate-fade-in">
      <button
        type="button"
        tabIndex={-1}
        aria-label="Close dialog backdrop"
        onClick={onClose}
        className="absolute inset-0 cursor-default"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        className={`relative w-full ${maxWidth} max-h-[90vh] overflow-y-auto rounded-2xl border border-border bg-popover p-6 text-popover-foreground shadow-2xl animate-scale-in`}
      >
        {title && (
          <div className="mb-4 flex items-center justify-between gap-4">
            <h3 id={titleId} className="text-base font-semibold tracking-tight text-foreground">
              {title}
            </h3>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close dialog"
              className="rounded-lg p-1.5 text-muted-foreground transition hover:bg-accent hover:text-accent-foreground"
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
        className={`${dims} shrink-0 rounded-full object-cover ring-2 ring-primary/30`}
      />
    );
  }

  return (
    <div
      aria-hidden="true"
      className={`${dims} flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-primary via-primary to-info font-bold text-primary-foreground ring-2 ring-border`}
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
  if (!pw) return { score: 0, label: "", color: "bg-muted" };
  let score = 0;
  if (pw.length >= 8) score++;
  if (pw.length >= 12) score++;
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) score++;
  if (/[0-9]/.test(pw) && /[^A-Za-z0-9]/.test(pw)) score++;
  const levels: Array<{ score: 1 | 2 | 3 | 4; label: string; color: string }> = [
    { score: 1, label: "Weak", color: "bg-destructive" },
    { score: 2, label: "Fair", color: "bg-warning" },
    { score: 3, label: "Good", color: "bg-info" },
    { score: 4, label: "Strong", color: "bg-success" },
  ];
  return levels[Math.min(3, Math.max(0, score - 1))]!;
}
