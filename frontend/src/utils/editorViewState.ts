const EXPLORER_PREFIX = "codz_explorer_state_v1:";
const TABS_PREFIX = "codz_editor_tabs_v1:";
const VIEW_PREFIX = "codz_editor_view_v1:";

export interface ExplorerState {
  expanded: Record<string, boolean>;
  notesExpanded: boolean;
}

export interface TabsState {
  openTabs: string[];
  activeFilePath: string | null;
}

function scopeKey(prefix: string, userId: string | undefined, projectId: string | undefined): string | null {
  if (!projectId) return null;
  return `${prefix}${userId || "guest"}:${projectId}`;
}

export function loadExplorerState(userId: string | undefined, projectId: string | undefined): ExplorerState {
  const key = scopeKey(EXPLORER_PREFIX, userId, projectId);
  if (!key) return { expanded: {}, notesExpanded: false };
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return { expanded: {}, notesExpanded: false };
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return { expanded: {}, notesExpanded: false };
    const exp = Reflect.get(parsed, "expanded");
    const notesExp = Reflect.get(parsed, "notesExpanded");
    const cleanExp: Record<string, boolean> = {};
    if (typeof exp === "object" && exp !== null) {
      for (const [k, v] of Object.entries(exp)) {
        if (v === true) cleanExp[k] = true;
      }
    }
    return { expanded: cleanExp, notesExpanded: notesExp === true };
  } catch {
    return { expanded: {}, notesExpanded: false };
  }
}

export function saveExplorerState(
  userId: string | undefined,
  projectId: string | undefined,
  state: ExplorerState
): void {
  const key = scopeKey(EXPLORER_PREFIX, userId, projectId);
  if (!key) return;
  try {
    localStorage.setItem(key, JSON.stringify(state));
  } catch {
    // Ignore storage quota failures
  }
}

export function migrateExplorerPaths(
  userId: string | undefined,
  projectId: string | undefined,
  oldPath: string,
  newPath: string,
  isFolder: boolean
): void {
  if (!isFolder || oldPath === newPath) return;
  const current = loadExplorerState(userId, projectId);
  let changed = false;
  const nextExpanded: Record<string, boolean> = {};
  for (const [p, v] of Object.entries(current.expanded)) {
    if (p === oldPath) {
      nextExpanded[newPath] = v;
      changed = true;
    } else if (p.startsWith(`${oldPath}/`)) {
      nextExpanded[newPath + p.slice(oldPath.length)] = v;
      changed = true;
    } else {
      nextExpanded[p] = v;
    }
  }
  if (changed) {
    saveExplorerState(userId, projectId, { ...current, expanded: nextExpanded });
  }
}

export function loadTabsState(userId: string | undefined, projectId: string | undefined): TabsState | null {
  const key = scopeKey(TABS_PREFIX, userId, projectId);
  if (!key) return null;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return null;
    const openTabs = Reflect.get(parsed, "openTabs");
    const activeFilePath = Reflect.get(parsed, "activeFilePath");
    if (!Array.isArray(openTabs)) return null;
    return {
      openTabs: openTabs.filter((t): t is string => typeof t === "string"),
      activeFilePath: typeof activeFilePath === "string" ? activeFilePath : null,
    };
  } catch {
    return null;
  }
}

export function saveTabsState(
  userId: string | undefined,
  projectId: string | undefined,
  state: TabsState
): void {
  const key = scopeKey(TABS_PREFIX, userId, projectId);
  if (!key) return;
  try {
    localStorage.setItem(key, JSON.stringify(state));
  } catch {
    // Ignore storage quota failures
  }
}

export function loadViewStates(userId: string | undefined, projectId: string | undefined): Record<string, unknown> {
  const key = scopeKey(VIEW_PREFIX, userId, projectId);
  if (!key) return {};
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function saveViewStateForFile(
  userId: string | undefined,
  projectId: string | undefined,
  filePath: string,
  viewState: unknown
): void {
  const key = scopeKey(VIEW_PREFIX, userId, projectId);
  if (!key || !filePath || !viewState) return;
  try {
    const current = loadViewStates(userId, projectId);
    current[filePath] = viewState;
    // Cap stored entries per project to keep localStorage fast and compact
    const keys = Object.keys(current);
    if (keys.length > 40) {
      for (const stale of keys.slice(0, keys.length - 40)) {
        delete current[stale];
      }
    }
    localStorage.setItem(key, JSON.stringify(current));
  } catch {
    // Ignore storage quota failures
  }
}

export function getViewStateForFile(
  userId: string | undefined,
  projectId: string | undefined,
  filePath: string
): unknown {
  const all = loadViewStates(userId, projectId);
  return all[filePath] ?? null;
}

export function migrateViewStatePaths(
  userId: string | undefined,
  projectId: string | undefined,
  oldPath: string,
  newPath: string,
  isFolder: boolean
): void {
  const key = scopeKey(VIEW_PREFIX, userId, projectId);
  if (!key || oldPath === newPath) return;
  try {
    const current = loadViewStates(userId, projectId);
    let changed = false;
    const next: Record<string, unknown> = {};
    for (const [p, val] of Object.entries(current)) {
      if (p === oldPath) {
        next[newPath] = val;
        changed = true;
      } else if (isFolder && p.startsWith(`${oldPath}/`)) {
        next[newPath + p.slice(oldPath.length)] = val;
        changed = true;
      } else {
        next[p] = val;
      }
    }
    if (changed) {
      localStorage.setItem(key, JSON.stringify(next));
    }
  } catch {
    // Ignore storage quota failures
  }
}
