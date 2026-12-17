import { AuthProviders, FileNode, Language, Project, User } from "./types";

const TOKEN_KEY = "codz_auth_token";

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers as Record<string, string> | undefined),
  };
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  const res = await fetch(path, { ...options, headers });
  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    try {
      const data = await res.json();
      if (typeof data.detail === "string") {
        detail = data.detail;
      } else if (Array.isArray(data.detail) && data.detail[0]?.msg) {
        detail = data.detail[0].msg;
      }
    } catch {
      // ignore non-json
    }
    throw new Error(detail);
  }

  if (res.status === 204) {
    return undefined as T;
  }
  return res.json() as Promise<T>;
}

export const api = {
  getAuthProviders: () => request<AuthProviders>("/api/auth/providers"),

  registerEmail: (payload: { name: string; email: string; password: string; profession?: string }) =>
    request<{ access_token: string; user: User }>("/api/auth/register", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  loginEmail: (payload: { email: string; password: string }) =>
    request<{ access_token: string; user: User }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  registerQuick: (payload: { name: string; username?: string; profession?: string }) =>
    request<{ access_token: string; user: User }>("/api/auth/quick-register", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  loginQuick: (payload: { username: string }) =>
    request<{ access_token: string; user: User }>("/api/auth/quick-login", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  upgradeAccount: (payload: { email: string; password: string }) =>
    request<User>("/api/auth/upgrade", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  getMe: () => request<User>("/api/auth/me"),

  getGoogleAuthUrl: () => request<{ auth_url: string }>("/api/auth/google/login"),

  // Projects & Files
  listProjects: () => request<Project[]>("/api/projects"),

  createProject: (payload: { name: string; language: Language }) =>
    request<Project>("/api/projects", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  importWorkspace: (payload: {
    name?: string;
    language: Language;
    entry_file: string;
    notes: string;
    nodes: { path: string; is_folder: boolean; content: string }[];
  }) =>
    request<Project>("/api/projects/import", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  getProject: (projectId: string) => request<Project>(`/api/projects/${projectId}`),

  updateProject: (
    projectId: string,
    payload: { name?: string; language?: Language; entry_file?: string; notes?: string }
  ) =>
    request<Project>(`/api/projects/${projectId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),

  deleteProject: (projectId: string) =>
    request<void>(`/api/projects/${projectId}`, { method: "DELETE" }),

  createNode: (projectId: string, payload: { path: string; is_folder: boolean; content?: string }) =>
    request<FileNode[]>(`/api/projects/${projectId}/nodes`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  bulkCreateNodes: (
    projectId: string,
    nodes: { path: string; is_folder: boolean; content: string }[],
    overwrite = true
  ) =>
    request<FileNode[]>(`/api/projects/${projectId}/nodes/bulk`, {
      method: "POST",
      body: JSON.stringify({ nodes, overwrite }),
    }),

  updateNode: (
    projectId: string,
    nodeId: string,
    payload: { new_path?: string; content?: string }
  ) =>
    request<FileNode[]>(`/api/projects/${projectId}/nodes/${nodeId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),

  deleteNode: (projectId: string, nodeId: string) =>
    request<FileNode[]>(`/api/projects/${projectId}/nodes/${nodeId}`, {
      method: "DELETE",
    }),

  runtimeInfo: () =>
    request<{ python_available: boolean; java_available: boolean; exec_timeout_sec: number }>(
      "/api/runtime/info"
    ),
};

export function getRunnerWsUrl(): string {
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${window.location.host}/ws/run`;
}
