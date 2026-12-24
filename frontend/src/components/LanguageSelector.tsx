import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Search, X } from "lucide-react";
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
  const [focusedIndex, setFocusedIndex] = useState(0);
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

  const runnableFiltered = useMemo(
    () => filtered.filter((opt) => opt.runnable && (opt.id === "java" || opt.id === "python")),
    [filtered]
  );

  useEffect(() => {
    if (!open) return;
    const selectedIdx = runnableFiltered.findIndex((o) => o.id === selectedLanguage);
    setFocusedIndex(selectedIdx >= 0 ? selectedIdx : 0);
  }, [open, query, runnableFiltered, selectedLanguage]);

  useEffect(() => {
    if (!open) return;
    const focusTimer = window.setTimeout(() => searchRef.current?.focus(), 0);
    const onDocDown = (e: MouseEvent) => {
      const target = e.target instanceof Node ? e.target : null;
      if (containerRef.current && target && !containerRef.current.contains(target)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocDown);
    document.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(focusTimer);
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

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (runnableFiltered.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setFocusedIndex((idx) => (idx + 1) % runnableFiltered.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setFocusedIndex((idx) => (idx - 1 + runnableFiltered.length) % runnableFiltered.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const target = runnableFiltered[focusedIndex];
      if (target) handleChoose(target);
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
          open
            ? "border-primary bg-primary/10 text-foreground"
            : isDark
            ? "border-border bg-card hover:bg-accent text-foreground"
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
        <ChevronDown
          className={`h-3.5 w-3.5 text-muted-foreground shrink-0 transition-transform duration-150 ${
            open ? "rotate-180" : ""
          }`}
        />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Select Language"
          className={`fixed sm:absolute left-1/2 -translate-x-1/2 sm:left-auto sm:translate-x-0 sm:right-0 top-14 sm:top-full sm:mt-2 w-[min(22rem,calc(100vw-1rem))] rounded-2xl border shadow-2xl z-50 overflow-hidden animate-scale-in ${
            isDark
              ? "bg-popover border-border text-foreground"
              : "bg-card border-border text-foreground"
          }`}
        >
          {/* Popover Header */}
          <div className="flex items-center justify-between px-4 pt-3.5 pb-2 border-b border-border/70">
            <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">
              Select Language
            </h3>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close language selector"
              className="rounded-lg p-1 text-muted-foreground hover:bg-accent hover:text-foreground transition"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Search Input */}
          <div className="px-3 pt-3 pb-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
              <input
                ref={searchRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={handleInputKeyDown}
                placeholder="Search language (Java, Python, C...)"
                aria-label="Search programming language"
                className={`w-full rounded-xl border pl-9 pr-8 py-2 text-xs focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary/40 transition ${
                  isDark
                    ? "bg-background border-border text-foreground placeholder:text-muted-foreground"
                    : "bg-muted/60 border-border text-foreground placeholder:text-muted-foreground"
                }`}
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          </div>

          {/* Language Cards */}
          <div role="listbox" aria-label="Available languages" className="max-h-[min(24rem,calc(100vh-14rem))] overflow-y-auto px-3 pb-3 space-y-2">
            {filtered.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border px-4 py-6 text-center space-y-1">
                <p className="text-xs font-medium text-foreground">No languages found</p>
                <p className="text-[11px] text-muted-foreground">
                  No languages match "{query}". Try Java or Python.
                </p>
              </div>
            ) : (
              filtered.map((opt) => {
                const isSelected = opt.id === selectedLanguage;
                const isDisabled = !opt.runnable;
                const runnableIdx = runnableFiltered.findIndex((r) => r.id === opt.id);
                const isKeyboardFocused = !isDisabled && runnableIdx === focusedIndex;

                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    disabled={isDisabled}
                    onMouseEnter={() => {
                      if (!isDisabled && runnableIdx >= 0) setFocusedIndex(runnableIdx);
                    }}
                    onClick={() => handleChoose(opt)}
                    className={`w-full flex items-start gap-3 rounded-xl border p-3 text-left transition ${
                      isDisabled
                        ? "border-border/60 bg-background/40 opacity-65 cursor-not-allowed"
                        : isSelected
                        ? "border-primary/60 bg-primary/10 ring-1 ring-primary/30"
                        : isKeyboardFocused
                        ? "border-primary/40 bg-accent"
                        : "border-border bg-card/70 hover:border-primary/40 hover:bg-accent/70"
                    }`}
                  >
                    <span
                      className={`mt-0.5 inline-flex h-8 w-11 items-center justify-center rounded-lg border text-[10px] font-bold tracking-wider shrink-0 ${opt.colorClass}`}
                    >
                      {opt.badge}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-foreground">{opt.name}</span>
                        <span className="rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                          {opt.version}
                        </span>
                        {isSelected && (
                          <span className="ml-auto inline-flex h-5 w-5 items-center justify-center rounded-full bg-primary text-primary-foreground shrink-0">
                            <Check className="h-3 w-3 stroke-[3]" />
                          </span>
                        )}
                        {!isSelected && opt.status === "coming_soon" && (
                          <span className="ml-auto rounded-full border border-border bg-muted px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-muted-foreground shrink-0">
                            Soon
                          </span>
                        )}
                        {!isSelected && opt.status === "unavailable" && (
                          <span className="ml-auto rounded-full border border-destructive/35 bg-destructive/10 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-destructive shrink-0">
                            Unavailable
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-[11px] text-muted-foreground leading-snug">
                        {opt.description}
                      </p>
                    </div>
                  </button>
                );
              })
            )}
          </div>

          <div className="border-t border-border/70 bg-background/40 px-4 py-2 text-[10px] text-muted-foreground">
            All project files, source code, and open tabs stay safe when switching languages.
          </div>
        </div>
      )}
    </div>
  );
};
