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
  must_change_password?: boolean;
  password_changed_at?: string | null;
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

export type CodingPeriod = "today" | "7d" | "30d" | "1y" | "all";

export interface ProfileStats {
  total_projects: number;
  java_projects: number;
  python_projects: number;
  total_files: number;
  total_folders: number;
  last_saved_project: string | null;
  last_opened_project: string | null;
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

export interface SavedFileSummary {
  id: string;
  name: string;
  path: string;
  folder_path: string;
  file_type: string;
  project_id: string;
  project_name: string;
  project_language: Language;
  size_bytes: number;
  updated_at: string;
}

export interface SavedFolderSummary {
  id: string;
  name: string;
  path: string;
  project_id: string;
  project_name: string;
  project_language: Language;
  updated_at: string;
}

export interface ActivityLogItem {
  id: string;
  action: string;
  project_id: string | null;
  details: string;
  status: string;
  created_at: string;
}

export interface CodingBucket {
  key: string;
  label: string;
  count: number;
  python_count: number;
  java_count: number;
}

export interface HeatmapDay {
  date: string;
  count: number;
}

export interface CodingActivitySummary {
  timezone: string;
  period: CodingPeriod;
  date_range_label: string;
  total_runs: number;
  active_days_in_period: number;
  all_time_runs: number;
  total_active_days: number;
  current_streak: number;
  longest_streak: number;
  buckets: CodingBucket[];
  heatmap_days: HeatmapDay[];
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
  total_projects_count: number;
  saved_files: SavedFileSummary[];
  saved_folders: SavedFolderSummary[];
  recent_activity: ActivityLogItem[];
  total_activity_count: number;
  coding_activity: CodingActivitySummary;
  active_sessions: UserSessionItem[];
}

export interface FileNode {
  id: string;
  project_id?: string;
  path: string;
  name: string;
  is_folder: boolean;
  is_binary?: boolean;
  mime_type?: string | null;
  content: string;
  updated_at?: string;
}

export type NoteBlock = Record<string, unknown>;

export type NoteFormat = "docx" | "blocknote";

export interface NoteSummary {
  id: string;
  user_id?: string;
  project_id: string;
  title: string;
  filename?: string;
  format?: NoteFormat;
  mime_type?: string | null;
  has_backup?: boolean;
  content_sha256?: string | null;
  content_size_bytes?: number | null;
  created_at?: string;
  updated_at?: string;
}

export interface NoteDocument extends NoteSummary {
  content: NoteBlock[];
  docxBytes?: Uint8Array;
  migration_warnings?: string[];
}

export interface ProjectFolder {
  id: string;
  user_id?: string;
  name: string;
  parent_id: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface Project {
  id: string;
  name: string;
  language: Language;
  entry_file: string;
  notes: string;
  folder_id?: string | null;
  deleted_at?: string | null;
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
  total_files: number;
  total_executions: number;
  python_executions: number;
  java_executions: number;
  failed_executions: number;
  infra_failures: number;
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
  java_projects: number;
  python_projects: number;
  file_count: number;
  execution_count: number;
  must_change_password: boolean;
  password_changed_at: string | null;
  password_reset_pending: boolean;
  active_session_count: number;
  last_login_at: string | null;
  last_activity_at: string | null;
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
  outcome: string;
  duration_ms: number;
  created_at: string;
}

export interface AdminAuthEventItem {
  id: string;
  user_id: string | null;
  username: string | null;
  email: string | null;
  event_type: string;
  success: boolean;
  ip_address: string;
  user_agent: string;
  failure_reason: string | null;
  created_at: string;
}

export interface AdminProjectOverviewItem {
  id: string;
  name: string;
  language: Language;
  owner_id: string;
  owner_name: string;
  owner_username: string;
  file_count: number;
  folder_count: number;
  created_at: string;
  updated_at: string;
}

export interface AdminDailyExecBucket {
  date: string;
  label: string;
  python_count: number;
  java_count: number;
}

export interface AdminProjectNodeItem {
  id: string;
  project_id: string;
  name: string;
  path: string;
  is_folder: boolean;
  size_bytes: number;
  updated_at: string;
}

export interface AdminFileContentData {
  id: string;
  project_id: string;
  project_name: string;
  language: Language;
  name: string;
  path: string;
  size_bytes: number;
  updated_at: string;
  content: string;
}

export interface AdminAuditLogItem {
  id: string;
  admin_user_id: string | null;
  admin_username: string | null;
  action: string;
  target_user_id: string | null;
  target_username: string | null;
  target_project_id: string | null;
  target_file_path: string | null;
  details: string;
  ip_address: string;
  result: string;
  created_at: string;
}

export interface AdminSecurityActionResponse {
  status: string;
  message: string;
  user: AdminUserItem;
}

export interface AdminDashboardData {
  stats: AdminPlatformStats;
  recent_registrations: AdminUserItem[];
  users: AdminUserItem[];
  total_users_matching: number;
  recent_executions: AdminExecutionItem[];
  recent_auth_events: AdminAuthEventItem[];
  projects_overview: AdminProjectOverviewItem[];
  execution_series: AdminDailyExecBucket[];
  audit_logs: AdminAuditLogItem[];
}

export interface AdminUserDetailData {
  user: AdminUserItem;
  projects: ProjectSummary[];
  login_history: AdminAuthEventItem[];
  has_login_history: boolean;
  recent_activity: ActivityLogItem[];
  recent_executions: AdminExecutionItem[];
  active_sessions: UserSessionItem[];
  audit_logs: AdminAuditLogItem[];
}
