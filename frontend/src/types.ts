export type Language = "java" | "python";

export interface User {
  id: string;
  name: string;
  username: string;
  email: string | null;
  profession: string | null;
  auth_provider: "email" | "quick" | "google";
  avatar_url: string | null;
  created_at: string;
}

export interface AuthProviders {
  email_password: boolean;
  quick_account: boolean;
  guest_mode: boolean;
  google_oauth: boolean;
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
