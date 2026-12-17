export type Language = "java" | "python";
export type UserRole = "user" | "admin";

export interface User {
  id: string;
  name: string;
  username: string;
  email: string | null;
  email_verified: boolean;
  role: UserRole;
  is_active: boolean;
  profession: string | null;
  auth_provider: "email" | "google";
  avatar_url: string | null;
  created_at: string;
  updated_at?: string | null;
}

export interface AuthProviders {
  email_password: boolean;
  guest_mode: boolean;
  allow_guest_execution: boolean;
  google_oauth: boolean;
  smtp_configured: boolean;
  require_auth_for_execution: boolean;
  csrf_token?: string;
}

export interface ProfileStats {
  total_projects: number;
  java_projects: number;
  python_projects: number;
  total_files: number;
  total_folders: number;
  last_saved_project: string | null;
  last_active_at: string | null;
}

export interface ProjectSummary {
  id: string;
  name: string;
  language: Language;
  entry_file: string;
  file_count: number;
  folder_count: number;
  created_at: string;
  updated_at: string;
}

export interface ActivityLogItem {
  id: string;
  action: string;
  project_id: string | null;
  details: string;
  created_at: string;
}

export interface UserSessionItem {
  id: string;
  user_agent: string;
  ip_address: string;
  created_at: string;
  last_seen_at: string;
  expires_at: string;
  is_current: boolean;
}

export interface DashboardData {
  user: User;
  stats: ProfileStats;
  projects: ProjectSummary[];
  recent_activity: ActivityLogItem[];
  active_sessions: UserSessionItem[];
}

export interface FileNode {
  id: string;
  project_id?: string;
  path: string;
  name: string;
  is_folder: boolean;
  content: string;
  updated_at?: string;
}

export interface Project {
  id: string;
  name: string;
  language: Language;
  entry_file: string;
  notes: string;
  created_at?: string;
  updated_at?: string;
  nodes?: FileNode[];
}

export interface ConsoleChunk {
  id: string;
  kind: "system" | "stdout" | "stderr" | "stdin";
  text: string;
}

export interface AdminPlatformStats {
  total_users: number;
  active_users: number;
  disabled_users: number;
  admin_users: number;
  total_projects: number;
  java_projects: number;
  python_projects: number;
  total_executions: number;
  python_executions: number;
  java_executions: number;
  failed_executions: number;
  executions_last_24h: number;
}

export interface AdminUserItem {
  id: string;
  name: string;
  username: string;
  email: string | null;
  role: UserRole;
  is_active: boolean;
  email_verified: boolean;
  auth_provider: string;
  project_count: number;
  execution_count: number;
  created_at: string;
  updated_at?: string | null;
}

export interface AdminExecutionItem {
  id: string;
  actor_type: string;
  username: string | null;
  language: string;
  mode: string;
  exit_code: number;
  duration_ms: number;
  created_at: string;
}

export interface AdminDashboardData {
  stats: AdminPlatformStats;
  recent_registrations: AdminUserItem[];
  users: AdminUserItem[];
  recent_executions: AdminExecutionItem[];
}
