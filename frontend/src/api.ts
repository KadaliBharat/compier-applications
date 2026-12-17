import { AuthProviders, DashboardData, FileNode, Language, Project, User } from "./types";

let cachedCsrfToken = "";

function readCookie(name: string): string {
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : "";
}

export function setCsrfToken(token: string): void {
  if (token) cachedCsrfToken = token;
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const method = (options.method || "GET").toUpperCase();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers as Record<string, string> | undefined),
  };

  if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
    const csrf = readCookie("codz_csrf") || cachedCsrfToken;
    if (csrf) {
      headers["X-CSRF-Token"] = csrf;
    }
  }

  const res = await fetch(path, {
    ...options,
    credentials: "include",
    headers,
  });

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
  getAuthProviders: async () => {
    const res = await request<AuthProviders>("/api/auth/providers");
    if (res.csrf_token) setCsrfToken(res.csrf_token);
    return res;
  },

  registerEmail: async (payload: { name: string; email: string; password: string; profession?: string }) => {
    const res = await request<{ user: User; csrf_token: string }>("/api/auth/register", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    setCsrfToken(res.csrf_token);
    return res;
  },

  loginEmail: async (payload: { email: string; password: string }) => {
    const res = await request<{ user: User; csrf_token: string }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    setCsrfToken(res.csrf_token);
    return res;
  },

  logout: () => request<{ status: string }>("/api/auth/logout", { method: "POST" }),

  forgotPassword: (email: string) =>
    request<{ message: string }>("/api/auth/forgot-password", {
      method: "POST",
      body: JSON.stringify({ email }),
    }),

  resetPassword: (token: string, new_password: string) =>
    request<{ status: string }>("/api/auth/reset-password", {
      method: "POST",
      body: JSON.stringify({ token, new_password }),
    }),

  verifyEmail: (token: string) =>
    request<{ status: string; email_verified: boolean }>("/api/auth/verify-email", {
      method: "POST",
      body: JSON.stringify({ token }),
    }),

  resendVerification: () =>
    request<{ message: string }>("/api/auth/resend-verification", { method: "POST" }),

  changePassword: (current_password: string, new_password: string) =>
    request<{ status: string }>("/api/auth/change-password", {
      method: "POST",
      body: JSON.stringify({ current_password, new_password }),
    }),

  getMe: () => request<User>("/api/auth/me"),

  getGoogleAuthUrl: () => request<{ auth_url: string }>("/api/auth/google/login"),

  // Profile & Dashboard
  getDashboard: () => request<DashboardData>("/api/profile/dashboard"),

  updateProfile: (payload: {
    name?: string;
    username?: string;
    profession?: string;
    avatar_url?: string;
  }) =>
    request<User>("/api/profile", {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),

  revokeSession: (sessionId: string) =>
    request<{ status: string }>(`/api/profile/sessions/${sessionId}/revoke`, { method: "POST" }),

  deleteAccount: (confirmation: string, password?: string) =>
    request<{ status: string }>("/api/profile", {
      method: "DELETE",
      body: JSON.stringify({ confirmation, password }),
    }),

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
    request<{
      python_available: boolean;
      java_available: boolean;
      exec_timeout_sec: number;
      allow_guest_execution: boolean;
      require_auth_for_execution: boolean;
    }>("/api/runtime/info"),
};

export function getRunnerWsUrl(): string {
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${window.location.host}/ws/run`;
}
