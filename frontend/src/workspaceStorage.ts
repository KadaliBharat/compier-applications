import { makeDefaultGuestProjects } from "./starterTemplates";
import type { Project } from "./types";

export const GUEST_STORAGE_KEY = "codz_guest_projects_v1";
export const LAST_PROJECT_KEY = "codz_last_cloud_project_v1";
export const PREFS_KEY = "codz_ide_prefs_v1";

export interface WorkspacePrefs {
  isDark: boolean;
  fontSize: number;
  leftWidth: number;
  rightWidth: number;
  bottomHeight: number;
  consoleDock: "right" | "bottom";
  wordWrap: boolean;
}

function isProjectList(value: unknown): value is Project[] {
  return Array.isArray(value) && value.length > 0 && value.every((item) => {
    if (typeof item !== "object" || item === null) return false;
    return typeof Reflect.get(item, "id") === "string"
      && typeof Reflect.get(item, "name") === "string"
      && typeof Reflect.get(item, "entry_file") === "string"
      && Array.isArray(Reflect.get(item, "nodes"));
  });
}

function upgradeLegacyDefaultGuestProject(proj: Project): Project {
  const defaults = makeDefaultGuestProjects();
  const nodes = proj.nodes || [];
  if (proj.id === "guest-python" && proj.language === "python") {
    const main = nodes.find((n) => !n.is_folder && n.path === "main.py");
    const hasLegacyUtil = nodes.some((n) => n.path === "utils/math_helpers.py");
    if (hasLegacyUtil && main?.content.includes("from utils.math_helpers import fibonacci") && main.content.includes("print(fibonacci(8))")) {
      return defaults.find((d) => d.language === "python") || proj;
    }
  }
  if (proj.id === "guest-java" && proj.language === "java") {
    const greeter = nodes.find((n) => !n.is_folder && n.path === "src/Greeter.java");
    if (greeter?.content.includes("Welcome to Codz Java Compiler.")) {
      return defaults.find((d) => d.language === "java") || proj;
    }
  }
  return proj;
}

export function loadGuestProjects(): Project[] {
  try {
    const raw = localStorage.getItem(GUEST_STORAGE_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (isProjectList(parsed)) return parsed.map(upgradeLegacyDefaultGuestProject);
    }
  } catch {
    // A malformed local cache should never block the guest workspace.
  }
  return makeDefaultGuestProjects();
}

function readPref(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined;
}

export function loadPrefs(): WorkspacePrefs {
  const defaults: WorkspacePrefs = {
    isDark: true,
    fontSize: 14,
    leftWidth: 264,
    rightWidth: 340,
    bottomHeight: 230,
    consoleDock: "right",
    wordWrap: true,
  };
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return defaults;
    const parsed: unknown = JSON.parse(raw);
    const isDark = readPref(parsed, "isDark");
    const legacyDarkTheme = readPref(parsed, "darkTheme");
    const fontSize = readPref(parsed, "fontSize");
    const leftWidth = readPref(parsed, "leftWidth");
    const rightWidth = readPref(parsed, "rightWidth");
    const bottomHeight = readPref(parsed, "bottomHeight");
    const consoleDock = readPref(parsed, "consoleDock");
    const wordWrap = readPref(parsed, "wordWrap");
    // Safely migrate any legacy "cloud-dark" or "codz-dark" selection to unified Dark mode
    const migratedIsDark =
      typeof isDark === "boolean"
        ? isDark
        : legacyDarkTheme === "cloud-dark" || legacyDarkTheme === "codz-dark"
        ? true
        : defaults.isDark;
    return {
      isDark: migratedIsDark,
      fontSize: typeof fontSize === "number" ? fontSize : defaults.fontSize,
      leftWidth: typeof leftWidth === "number" ? leftWidth : defaults.leftWidth,
      rightWidth: typeof rightWidth === "number" ? rightWidth : defaults.rightWidth,
      bottomHeight: typeof bottomHeight === "number" ? bottomHeight : defaults.bottomHeight,
      consoleDock: consoleDock === "bottom" ? "bottom" : "right",
      wordWrap: typeof wordWrap === "boolean" ? wordWrap : defaults.wordWrap,
    };
  } catch {
    return defaults;
  }
}

export function getMonacoLanguage(path: string | null): string {
  if (!path) return "plaintext";
  if (path.endsWith(".java")) return "java";
  if (path.endsWith(".py")) return "python";
  if (path.endsWith(".json")) return "json";
  if (path.endsWith(".xml") || path.endsWith(".html")) return "xml";
  if (path.endsWith(".md")) return "markdown";
  return "plaintext";
}
