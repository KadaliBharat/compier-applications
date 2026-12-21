import type { Language } from "./types";

export type LanguageRegistryId = Language | "c" | "cpp";
export type LanguageStatus = "supported" | "unavailable" | "coming_soon";

export interface LanguageOption {
  id: LanguageRegistryId;
  name: string;
  shortLabel: string;
  version: string;
  badge: string;
  colorClass: string;
  dotClass: string;
  defaultEntry: string;
  extensions: string[];
  monacoLanguage: string;
  description: string;
  status: LanguageStatus;
  runnable: boolean;
}

const LAST_LANG_PREFIX = "codz_project_lang_v1:";

export const LANGUAGE_REGISTRY: LanguageOption[] = [
  {
    id: "python",
    name: "Python",
    shortLabel: "PY",
    version: "Python 3",
    badge: "PY",
    colorClass: "bg-info/15 text-info border-info/30",
    dotClass: "bg-info",
    defaultEntry: "main.py",
    extensions: [".py"],
    monacoLanguage: "python",
    description: "Fast scripting, DSA, and interactive input()",
    status: "supported",
    runnable: true,
  },
  {
    id: "java",
    name: "Java",
    shortLabel: "JAVA",
    version: "OpenJDK 21",
    badge: "JAVA",
    colorClass: "bg-warning/15 text-warning border-warning/30",
    dotClass: "bg-warning",
    defaultEntry: "src/Main.java",
    extensions: [".java"],
    monacoLanguage: "java",
    description: "Single & multi-file Java compilation with Scanner",
    status: "supported",
    runnable: true,
  },
  {
    id: "c",
    name: "C",
    shortLabel: "C",
    version: "GCC (Planned)",
    badge: "C",
    colorClass: "bg-emerald-500/10 text-emerald-400 border-emerald-500/25",
    dotClass: "bg-emerald-400",
    defaultEntry: "main.c",
    extensions: [".c", ".h"],
    monacoLanguage: "c",
    description: "Pending EC2 GCC toolchain & sandbox verification",
    status: "coming_soon",
    runnable: false,
  },
  {
    id: "cpp",
    name: "C++",
    shortLabel: "C++",
    version: "G++ (Planned)",
    badge: "C++",
    colorClass: "bg-indigo-500/10 text-indigo-400 border-indigo-500/25",
    dotClass: "bg-indigo-400",
    defaultEntry: "main.cpp",
    extensions: [".cpp", ".hpp", ".cc"],
    monacoLanguage: "cpp",
    description: "Pending EC2 G++ toolchain & sandbox verification",
    status: "coming_soon",
    runnable: false,
  },
];

export function resolveLanguageOptions(runtimeAvailability?: {
  python_available?: boolean;
  java_available?: boolean;
}): LanguageOption[] {
  return LANGUAGE_REGISTRY.map((lang) => {
    if (lang.id === "python" && runtimeAvailability && runtimeAvailability.python_available === false) {
      return { ...lang, status: "unavailable", runnable: false };
    }
    if (lang.id === "java" && runtimeAvailability && runtimeAvailability.java_available === false) {
      return { ...lang, status: "unavailable", runnable: false };
    }
    return lang;
  });
}

export function getLanguageOption(id: string | undefined): LanguageOption {
  return LANGUAGE_REGISTRY.find((l) => l.id === id) || LANGUAGE_REGISTRY[0]!;
}

export function rememberProjectLanguage(projectId: string | undefined, language: Language): void {
  if (!projectId) return;
  try {
    localStorage.setItem(`${LAST_LANG_PREFIX}${projectId}`, language);
  } catch {
    // ignore storage errors
  }
}

export function getRememberedProjectLanguage(projectId: string | undefined): Language | null {
  if (!projectId) return null;
  try {
    const val = localStorage.getItem(`${LAST_LANG_PREFIX}${projectId}`);
    return val === "java" || val === "python" ? val : null;
  } catch {
    return null;
  }
}
