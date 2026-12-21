import {
  AdminDashboardData,
  AdminFileContentData,
  AdminProjectNodeItem,
  AdminSecurityActionResponse,
  AdminUserDetailData,
  AdminUserItem,
  AuthProviders,
  CodingPeriod,
  DashboardData,
  FileNode,
  Language,
  NoteBlock,
  NoteDocument,
  NoteSummary,
  Project,
  ProjectFolder,
  User,
  UserRole,
} from "./types";

let cachedCsrfToken = "";

function readBaseUrl(value: unknown): string {
  return typeof value === "string" ? value.trim().replace(/\/+$/, "") : "";
}

const API_BASE_URL = readBaseUrl(import.meta.env["VITE_API_BASE_URL"]);
const WS_BASE_URL = readBaseUrl(import.meta.env["VITE_WS_BASE_URL"]);

function apiUrl(path: string): string {
  return `${API_BASE_URL}${path}`;
}

function readCookie(name: string): string {
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return match?.[1] ? decodeURIComponent(match[1]) : "";
}

export function setCsrfToken(token: string): void {
  if (token) cachedCsrfToken = token;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

function mapHttpErrorMessage(path: string, status: number, serverDetail?: string): string {
  const cleanDetail = (serverDetail || "").trim();
  if (status === 502 || status === 504) {
    return "Unable to connect to the server. Please try again.";
  }
  if (status === 503) {
    return cleanDetail && !cleanDetail.startsWith("<")
      ? cleanDetail
      : "Unable to connect to the server. Please try again.";
  }
  if (status >= 500) {
    return "Something went wrong. Please try again later.";
  }
  if (status === 401 && path === "/api/auth/login") {
    return "Incorrect email or password.";
  }
  if (status === 409 && path === "/api/auth/register") {
    return "An account with this email already exists.";
  }
  if (cleanDetail && !cleanDetail.startsWith("<")) {
    return cleanDetail;
  }
  if (status === 401) {
    return "Please sign in to continue.";
  }
  if (status === 422) {
    return "Please enter valid information and try again.";
  }
  return "Something went wrong. Please try again later.";
}

function request<T>(path: string, options?: RequestInit): Promise<T>;
async function request<T>(path: string, options: RequestInit = {}): Promise<T | undefined> {
  const method = (options.method || "GET").toUpperCase();
  const headers = new Headers(options.headers);
  if (!headers.has("Content-Type") && !(options.body instanceof FormData)) {
    headers.set("Content-Type", "application/json");
  }

  if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
    const csrf = readCookie("codz_csrf") || cachedCsrfToken;
    if (csrf) {
      headers.set("X-CSRF-Token", csrf);
    }
  }

  const maxAttempts = method === "GET" ? 2 : 1;
  let response: Response | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      response = await fetch(apiUrl(path), {
        ...options,
        credentials: "include",
        headers,
      });
      break;
    } catch {
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 250));
      }
    }
  }

  if (!response) {
    const isOffline = typeof navigator !== "undefined" && navigator.onLine === false;
    throw new ApiError(
      isOffline
        ? "Network connection failed. Please check your connection."
        : "Unable to connect to the server. Please try again.",
      0
    );
  }
  const res = response;

  if (!res.ok) {
    let rawDetail = "";
    try {
      const contentType = res.headers.get("content-type") || "";
      if (contentType.includes("application/json")) {
        const data = await res.json();
        if (typeof data.detail === "string") {
          rawDetail = data.detail;
        } else if (Array.isArray(data.detail) && data.detail[0]?.msg) {
          rawDetail = data.detail[0].msg;
        }
      }
    } catch {
      // ignore non-json responses (e.g. proxy HTML error pages)
    }
    throw new ApiError(mapHttpErrorMessage(path, res.status, rawDetail), res.status);
  }

  if (res.status === 204) {
    return undefined;
  }
  return res.json();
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
  getDashboard: (params?: {
    period?: CodingPeriod;
    tz?: string;
    last_project_id?: string | null;
    activity_page?: number;
    activity_limit?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params?.period) qs.set("period", params.period);
    if (params?.tz) qs.set("tz", params.tz);
    if (params?.last_project_id) qs.set("last_project_id", params.last_project_id);
    if (params?.activity_page) qs.set("activity_page", String(params.activity_page));
    if (params?.activity_limit) qs.set("activity_limit", String(params.activity_limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return request<DashboardData>(`/api/profile/dashboard${suffix}`);
  },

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

  listBinProjects: () => request<Project[]>("/api/projects/bin"),

  listProjectFolders: () => request<ProjectFolder[]>("/api/projects/folders"),

  createProjectFolder: (payload: { name: string; parent_id?: string | null }) =>
    request<ProjectFolder>("/api/projects/folders", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  updateProjectFolder: (folderId: string, payload: { name?: string; parent_id?: string | null }) =>
    request<ProjectFolder>(`/api/projects/folders/${folderId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),

  deleteProjectFolder: (folderId: string) =>
    request<void>(`/api/projects/folders/${folderId}`, { method: "DELETE" }),

  createProject: (payload: { name: string; language: Language; folder_id?: string | null }) =>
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
    payload: { name?: string; language?: Language; entry_file?: string; notes?: string; folder_id?: string | null }
  ) =>
    request<Project>(`/api/projects/${projectId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),

  duplicateProject: (projectId: string) =>
    request<Project>(`/api/projects/${projectId}/duplicate`, { method: "POST" }),

  restoreProject: (projectId: string) =>
    request<Project>(`/api/projects/${projectId}/restore`, { method: "POST" }),

  deleteProject: (projectId: string, permanent = false) =>
    request<void>(`/api/projects/${projectId}${permanent ? "?permanent=true" : ""}`, { method: "DELETE" }),

  downloadProjectZipBlob: async (projectId: string): Promise<Blob> => {
    const res = await fetch(apiUrl(`/api/projects/${projectId}/export`), {
      method: "GET",
      credentials: "include",
    });
    if (!res.ok) throw new ApiError("Could not download project ZIP.", res.status);
    return res.blob();
  },

  downloadAllProjectsZipBlob: async (): Promise<Blob> => {
    const res = await fetch(apiUrl("/api/projects/export-all"), {
      method: "GET",
      credentials: "include",
    });
    if (!res.ok) throw new ApiError("Could not download projects archive.", res.status);
    return res.blob();
  },

  createNode: (
    projectId: string,
    payload: { path: string; is_folder: boolean; content?: string },
    opts?: { changedOnly?: boolean }
  ) =>
    request<FileNode[]>(`/api/projects/${projectId}/nodes${opts?.changedOnly ? "?changed_only=true" : ""}`, {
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
    payload: { new_path?: string; content?: string; overwrite?: boolean },
    opts?: { changedOnly?: boolean }
  ) =>
    request<FileNode[]>(
      `/api/projects/${projectId}/nodes/${nodeId}${opts?.changedOnly ? "?changed_only=true" : ""}`,
      {
        method: "PATCH",
        body: JSON.stringify(payload),
      }
    ),

  deleteNode: (projectId: string, nodeId: string, opts?: { changedOnly?: boolean }) =>
    request<FileNode[]>(
      `/api/projects/${projectId}/nodes/${nodeId}${opts?.changedOnly ? "?changed_only=true" : ""}`,
      {
        method: "DELETE",
      }
    ),

  uploadBinaryNode: (projectId: string, file: File, path?: string) => {
    const formData = new FormData();
    formData.append("file", file);
    if (path) {
      formData.append("path", path);
    }
    return request<FileNode[]>(`/api/projects/${projectId}/nodes/upload-binary`, {
      method: "POST",
      body: formData,
    });
  },

  getNodeDownloadUrl: (projectId: string, nodeId: string) =>
    apiUrl(`/api/projects/${projectId}/nodes/${nodeId}/download`),

  downloadNodeBlob: async (projectId: string, nodeId: string): Promise<Blob> => {
    const res = await fetch(apiUrl(`/api/projects/${projectId}/nodes/${nodeId}/download`), {
      method: "GET",
      credentials: "include",
    });
    if (!res.ok) {
      throw new ApiError("Unable to download document from workspace.", res.status);
    }
    return res.blob();
  },

  // Documents & Notes (Rebodocs DOCX stored in private S3 / local storage + legacy BlockNote migration)
  listNotes: (projectId: string, q?: string) => {
    const suffix = q && q.trim() ? `?q=${encodeURIComponent(q.trim())}` : "";
    return request<NoteSummary[]>(`/api/projects/${projectId}/notes${suffix}`);
  },

  createNote: (projectId: string, payload: { title: string; format?: "docx" | "blocknote"; content?: NoteBlock[] }) =>
    request<NoteDocument>(`/api/projects/${projectId}/notes`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  getNote: (projectId: string, noteId: string) =>
    request<NoteDocument>(`/api/projects/${projectId}/notes/${noteId}`),

  downloadNoteDocxBlob: async (projectId: string, noteId: string): Promise<Blob> => {
    const res = await fetch(apiUrl(`/api/projects/${projectId}/notes/${noteId}/download`), {
      method: "GET",
      credentials: "include",
    });
    if (!res.ok) {
      throw new ApiError("Unable to load Word document from storage.", res.status);
    }
    return res.blob();
  },

  saveNoteDocx: (
    projectId: string,
    noteId: string,
    bytes: Uint8Array,
    filename: string,
    title?: string
  ) => {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const blob = new Blob([copy.buffer], {
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    });
    const formData = new FormData();
    formData.append("file", blob, filename || "document.docx");
    if (title) {
      formData.append("title", title);
    }
    return request<NoteSummary>(`/api/projects/${projectId}/notes/${noteId}/content`, {
      method: "PUT",
      body: formData,
    });
  },

  importDocxNoteFile: (projectId: string, file: File, title?: string) => {
    const formData = new FormData();
    formData.append("file", file);
    if (title) {
      formData.append("title", title);
    }
    return request<NoteSummary>(`/api/projects/${projectId}/notes/import-docx-file`, {
      method: "POST",
      body: formData,
    });
  },

  migrateNoteToDocx: (projectId: string, noteId: string) =>
    request<NoteDocument>(`/api/projects/${projectId}/notes/${noteId}/migrate-to-docx`, {
      method: "POST",
    }),

  downloadNoteBackupBlob: async (projectId: string, noteId: string): Promise<Blob> => {
    const res = await fetch(apiUrl(`/api/projects/${projectId}/notes/${noteId}/backup`), {
      method: "GET",
      credentials: "include",
    });
    if (!res.ok) {
      throw new ApiError("Unable to download original note backup.", res.status);
    }
    return res.blob();
  },

  updateNote: (
    projectId: string,
    noteId: string,
    payload: { title?: string; content?: NoteBlock[] }
  ) =>
    request<NoteDocument>(`/api/projects/${projectId}/notes/${noteId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),

  duplicateNote: (projectId: string, noteId: string) =>
    request<NoteSummary>(`/api/projects/${projectId}/notes/${noteId}/duplicate`, {
      method: "POST",
    }),

  deleteNote: (projectId: string, noteId: string) =>
    request<void>(`/api/projects/${projectId}/notes/${noteId}`, {
      method: "DELETE",
    }),

  convertDocxToNote: (projectId: string, nodeId: string) =>
    request<NoteSummary>(`/api/projects/${projectId}/notes/import-docx/${nodeId}`, {
      method: "POST",
    }),

  runtimeInfo: () =>
    request<{
      python_available: boolean;
      java_available: boolean;
      exec_timeout_sec: number;
      allow_guest_execution: boolean;
      require_auth_for_execution: boolean;
    }>("/api/runtime/info"),

  // Admin RBAC endpoints
  getAdminDashboard: (params?: {
    search?: string;
    role?: string;
    account_status?: string;
    sort_by?: string;
    page?: number;
    limit?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params?.search) qs.set("search", params.search);
    if (params?.role && params.role !== "all") qs.set("role", params.role);
    if (params?.account_status && params.account_status !== "all") qs.set("account_status", params.account_status);
    if (params?.sort_by) qs.set("sort_by", params.sort_by);
    if (params?.page) qs.set("page", String(params.page));
    if (params?.limit) qs.set("limit", String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return request<AdminDashboardData>(`/api/admin/dashboard${suffix}`);
  },

  getAdminUserDetails: (userId: string) =>
    request<AdminUserDetailData>(`/api/admin/users/${userId}/details`),

  updateAdminUser: (userId: string, payload: { is_active?: boolean; role?: UserRole }) =>
    request<AdminUserItem>(`/api/admin/users/${userId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),

  inspectAdminProjectNodes: (userId: string, projectId: string) =>
    request<AdminProjectNodeItem[]>(`/api/admin/users/${userId}/projects/${projectId}/nodes`),

  inspectAdminFileContent: (userId: string, projectId: string, nodeId: string) =>
    request<AdminFileContentData>(
      `/api/admin/users/${userId}/projects/${projectId}/files/${nodeId}/content`
    ),

  triggerAdminPasswordReset: (userId: string) =>
    request<AdminSecurityActionResponse>(`/api/admin/users/${userId}/security/trigger-reset`, {
      method: "POST",
    }),

  forceAdminPasswordChange: (userId: string, required: boolean) =>
    request<AdminSecurityActionResponse>(
      `/api/admin/users/${userId}/security/force-password-change`,
      {
        method: "POST",
        body: JSON.stringify({ required }),
      }
    ),

  revokeAdminUserSessions: (userId: string) =>
    request<AdminSecurityActionResponse>(`/api/admin/users/${userId}/security/revoke-sessions`, {
      method: "POST",
    }),
};

export function getRunnerWsUrl(): string {
  if (WS_BASE_URL) return `${WS_BASE_URL}/ws/run`;
  if (API_BASE_URL) {
    const wsProtocol = API_BASE_URL.startsWith("https:") ? "wss:" : "ws:";
    const withoutProtocol = API_BASE_URL.replace(/^https?:\/\//, "");
    return `${wsProtocol}//${withoutProtocol}/ws/run`;
  }
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${window.location.host}/ws/run`;
}
