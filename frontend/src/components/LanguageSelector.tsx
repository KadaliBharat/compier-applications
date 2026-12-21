import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Search } from "lucide-react";
import { LanguageOption, resolveLanguageOptions } from "../languageRegistry";
import type { Language } from "../types";

interface LanguageSelectorProps {
  selectedLanguage: Language;
  isDark: boolean;
  runtimeAvailability?: {
    python_available?: boolean;
    java_available?: boolean;
  };
  onSelectLanguage: (language: Language) => void;
}

export const LanguageSelector: React.FC<LanguageSelectorProps> = ({
  selectedLanguage,
  isDark,
  runtimeAvailability,
  onSelectLanguage,
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const options = useMemo(
    () => resolveLanguageOptions(runtimeAvailability),
    [runtimeAvailability]
  );

  const active = useMemo(
    () => options.find((o) => o.id === selectedLanguage) || options[0]!,
    [options, selectedLanguage]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (opt) =>
        opt.name.toLowerCase().includes(q) ||
        opt.version.toLowerCase().includes(q) ||
        opt.badge.toLowerCase().includes(q) ||
        opt.description.toLowerCase().includes(q)
    );
  }, [options, query]);

  useEffect(() => {
    if (!open) return;
    window.setTimeout(() => searchRef.current?.focus(), 0);
    const onDocDown = (e: MouseEvent) => {
      const target = e.target instanceof Node ? e.target : null;
      if (containerRef.current && target && !containerRef.current.contains(target)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDocDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const handleChoose = (opt: LanguageOption) => {
    if (!opt.runnable || (opt.id !== "java" && opt.id !== "python")) return;
    setOpen(false);
    setQuery("");
    if (opt.id !== selectedLanguage) {
      onSelectLanguage(opt.id);
    }
  };

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Select programming language (current: ${active.name} ${active.version})`}
        title={`Language: ${active.name} (${active.version}) — click to switch`}
        onClick={() => setOpen((v) => !v)}
        className={`flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition ${
          isDark
            ? "border-border/15 bg-card/[0.04] hover:bg-card/[0.08] text-foreground"
            : "border-border bg-card hover:bg-muted text-foreground"
        }`}
      >
        <span
          className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-bold tracking-wider ${active.colorClass}`}
        >
          <span className={`h-1.5 w-1.5 rounded-full ${active.dotClass}`} />
          {active.shortLabel}
        </span>
        <span className="hidden lg:inline font-semibold">{active.name}</span>
        <span className="hidden xl:inline text-[11px] text-muted-foreground">
          {active.version}
        </span>
        <ChevronDown className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label="Programming languages"
          className={`absolute left-0 sm:right-0 sm:left-auto top-full mt-2 w-72 rounded-2xl border shadow-2xl z-50 p-2 animate-scale-in ${
            isDark ? "bg-popover border-border/15 text-foreground" : "bg-card border-border text-foreground"
          }`}
        >
          <div className="px-1.5 pb-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
              <input
                ref={searchRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search language (Java, Python, C...)"
                aria-label="Search programming language"
                className={`w-full rounded-xl border pl-8 pr-3 py-1.5 text-xs focus:outline-none focus:border-primary ${
                  isDark
                    ? "bg-background border-border/15 text-foreground placeholder:text-muted-foreground"
                    : "bg-muted/50 border-border text-foreground placeholder:text-muted-foreground"
                }`}
              />
            </div>
          </div>

          <div className="max-h-64 overflow-y-auto space-y-1">
            {filtered.length === 0 ? (
              <div className="px-3 py-4 text-center text-xs text-muted-foreground">
                No languages match "{query}".
              </div>
            ) : (
              filtered.map((opt) => {
                const isSelected = opt.id === selectedLanguage;
                const isDisabled = !opt.runnable;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    disabled={isDisabled}
                    onClick={() => handleChoose(opt)}
                    className={`w-full flex items-start gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs transition ${
                      isDisabled
                        ? "opacity-60 cursor-not-allowed"
                        : isSelected
                        ? "bg-primary/15 border border-primary/30"
                        : isDark
                        ? "hover:bg-card/[0.06] border border-transparent"
                        : "hover:bg-muted border border-transparent"
                    }`}
                  >
                    <span
                      className={`mt-0.5 inline-flex h-6 w-9 items-center justify-center rounded-md border text-[9px] font-bold tracking-wider shrink-0 ${opt.colorClass}`}
                    >
                      {opt.badge}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="font-semibold text-foreground">{opt.name}</span>
                        <span className="text-[10px] text-muted-foreground">{opt.version}</span>
                        {isSelected && <Check className="ml-auto h-3.5 w-3.5 text-primary shrink-0" />}
                        {opt.status === "coming_soon" && (
                          <span className="ml-auto rounded-full border border-border/30 bg-muted px-1.5 py-0 text-[9px] font-semibold uppercase text-muted-foreground shrink-0">
                            Soon
                          </span>
                        )}
                        {opt.status === "unavailable" && (
                          <span className="ml-auto rounded-full border border-destructive/30 bg-destructive/10 px-1.5 py-0 text-[9px] font-semibold uppercase text-destructive shrink-0">
                            Unavailable
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-[10px] text-muted-foreground leading-snug">
                        {opt.description}
                      </p>
                    </div>
                  </button>
                );
              })
            )}
          </div>

          <div className="mt-2 pt-1.5 border-t border-border/[0.08] px-2 text-[10px] text-muted-foreground leading-snug">
            Switching languages keeps all existing project files and extensions safe.
          </div>
        </div>
      )}
    </div>
  );
};
