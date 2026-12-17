import React from "react";
import {
  CheckCircle2,
  FileCode2,
  FolderPlus,
  FolderKanban,
  KeyRound,
  LogIn,
  LogOut,
  Pencil,
  Play,
  Shield,
  Sparkles,
  Trash2,
  UploadCloud,
  XCircle,
} from "lucide-react";

export function detectBrowserTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata";
  } catch {
    return "Asia/Kolkata";
  }
}

export function parseUtcDate(iso?: string | null): Date | null {
  if (!iso) return null;
  const hasTz = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(iso);
  const d = new Date(hasTz ? iso : `${iso}Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function formatLocalDateTime(iso?: string | null, tz: string = detectBrowserTimezone()): string {
  const d = parseUtcDate(iso);
  if (!d) return "—";
  try {
    return d.toLocaleString("en-IN", {
      timeZone: tz,
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    });
  } catch {
    return d.toLocaleString(undefined, {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    });
  }
}

export function formatRelativeTime(iso?: string | null): string {
  const d = parseUtcDate(iso);
  if (!d) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - d.getTime()) / 1000));
  if (diffSec < 60) return "just now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins} minute${mins === 1 ? "" : "s"} ago`;
  const hrs = Math.floor(diffSec / 3600);
  if (hrs < 24) return `${hrs} hour${hrs === 1 ? "" : "s"} ago`;
  const days = Math.floor(diffSec / 86400);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

export interface FormattedActivity {
  title: string;
  description: string;
  statusLabel?: "Success" | "Failed";
  tone: string;
  icon: React.ReactNode;
}

function cleanHumanDetail(action: string, rawDetails: string): { title: string; description: string; statusLabel?: "Success" | "Failed" } {
  const text = (rawDetails || "").trim();

  switch (action) {
    case "account_created":
      return {
        title: "Account created",
        description: "Your Codz account was created successfully.",
        statusLabel: "Success",
      };
    case "login":
      return {
        title: "Login successful",
        description: text.toLowerCase().includes("google")
          ? "You signed in to Codz with Google."
          : "You signed in to Codz.",
        statusLabel: "Success",
      };
    case "login_failed":
      return {
        title: "Login failed",
        description: text || "A sign-in attempt was unsuccessful.",
        statusLabel: "Failed",
      };
    case "logout":
      return {
        title: "Logout",
        description: "You signed out of Codz.",
        statusLabel: "Success",
      };
    case "project_created": {
      const m = text.match(/Created\s+(java|python)\s+project\s+'([^']+)'/i);
      return {
        title: "Project created",
        description: m ? `You created the ${m[1].toUpperCase()} project "${m[2]}".` : "You created a new project.",
      };
    }
    case "project_modified": {
      const m = text.match(/Project\s+'([^']+)':\s*(.+)/i);
      return {
        title: "Project updated",
        description: m ? `You updated "${m[1]}".` : "You updated your project settings.",
      };
    }
    case "project_deleted": {
      const m = text.match(/Deleted project\s+'([^']+)'/i);
      return {
        title: "Project deleted",
        description: m ? `You deleted project "${m[1]}".` : "You deleted a project.",
      };
    }
    case "file_created": {
      const m = text.match(/File\s+'([^']+)'\s+in\s+(.+)/i);
      return {
        title: "File created",
        description: m ? `You created "${m[1]}" in ${m[2]}.` : "You created a new file.",
      };
    }
    case "folder_created": {
      const m = text.match(/Folder\s+'([^']+)'\s+in\s+(.+)/i);
      return {
        title: "Folder created",
        description: m ? `You created folder "${m[1]}" in ${m[2]}.` : "You created a new folder.",
      };
    }
    case "file_saved": {
      const m = text.match(/Saved\s+'([^']+)'\s+in\s+(.+)/i);
      return {
        title: "File updated",
        description: m ? `You saved changes to "${m[1]}" in ${m[2]}.` : "You saved file changes.",
      };
    }
    case "node_renamed": {
      const m = text.match(/Renamed\s+'([^']+)'\s*->\s*'([^']+)'/i);
      return {
        title: "Item renamed",
        description: m ? `You renamed "${m[1]}" to "${m[2]}".` : "You renamed a file or folder.",
      };
    }
    case "node_deleted": {
      const m = text.match(/Deleted\s+'([^']+)'\s+from\s+(.+)/i);
      return {
        title: "File deleted",
        description: m ? `You deleted "${m[1]}" from ${m[2]}.` : "You deleted a project file or folder.",
      };
    }
    case "bulk_upload": {
      const m = text.match(/Uploaded\s+(\d+)\s+files?\s+into\s+(.+)/i);
      return {
        title: "Files uploaded",
        description: m ? `You uploaded ${m[1]} file(s) into ${m[2]}.` : "You uploaded project files.",
      };
    }
    case "guest_imported": {
      const m = text.match(/Imported guest workspace\s+'([^']+)'/i);
      return {
        title: "Workspace imported",
        description: m ? `You saved local workspace "${m[1]}" to your account.` : "You imported a workspace to your account.",
      };
    }
    case "code_executed":
      return {
        title: "Code executed",
        description: text || "You ran a program in the Codz sandbox.",
      };
    case "password_changed":
      return {
        title: "Password changed",
        description: "Your account password was updated.",
        statusLabel: "Success",
      };
    case "password_reset":
      return {
        title: "Password reset",
        description: "Your password was reset using a verification link.",
        statusLabel: "Success",
      };
    case "email_verified":
      return {
        title: "Email verified",
        description: "Your email address was confirmed.",
        statusLabel: "Success",
      };
    case "profile_updated":
      return {
        title: "Profile updated",
        description: "Your profile details were updated.",
      };
    case "session_revoked":
      return {
        title: "Session signed out",
        description: "You signed out of a remote browser session.",
      };
    case "admin_user_updated":
      return {
        title: "Account updated by admin",
        description: text || "Administrator updated account settings.",
      };
    case "admin_bootstrapped":
      return {
        title: "Administrator provisioned",
        description: "Administrator role activated for this account.",
      };
    default:
      return {
        title: "Account activity",
        description: text || "Activity recorded on your account.",
      };
  }
}

export function formatActivityItem(action: string, details: string, status?: string): FormattedActivity {
  const base = cleanHumanDetail(action, details);
  const statusLabel: "Success" | "Failed" | undefined =
    status === "failed" ? "Failed" : base.statusLabel;

  switch (action) {
    case "account_created":
    case "email_verified":
      return {
        ...base,
        statusLabel,
        icon: <Sparkles className="h-3.5 w-3.5 text-emerald-400" />,
        tone: "bg-emerald-500/15 border-emerald-500/30",
      };
    case "login":
      return {
        ...base,
        statusLabel,
        icon: <LogIn className="h-3.5 w-3.5 text-cyan-400" />,
        tone: "bg-cyan-500/15 border-cyan-500/30",
      };
    case "login_failed":
      return {
        ...base,
        statusLabel: "Failed",
        icon: <XCircle className="h-3.5 w-3.5 text-rose-400" />,
        tone: "bg-rose-500/15 border-rose-500/30",
      };
    case "logout":
    case "session_revoked":
      return {
        ...base,
        statusLabel,
        icon: <LogOut className="h-3.5 w-3.5 text-slate-300" />,
        tone: "bg-slate-500/15 border-slate-500/30",
      };
    case "project_created":
    case "guest_imported":
      return {
        ...base,
        icon: <FolderKanban className="h-3.5 w-3.5 text-indigo-400" />,
        tone: "bg-indigo-500/15 border-indigo-500/30",
      };
    case "project_modified":
    case "profile_updated":
    case "node_renamed":
      return {
        ...base,
        icon: <Pencil className="h-3.5 w-3.5 text-violet-400" />,
        tone: "bg-violet-500/15 border-violet-500/30",
      };
    case "project_deleted":
    case "node_deleted":
      return {
        ...base,
        icon: <Trash2 className="h-3.5 w-3.5 text-rose-400" />,
        tone: "bg-rose-500/15 border-rose-500/30",
      };
    case "file_created":
    case "file_saved":
      return {
        ...base,
        icon: <FileCode2 className="h-3.5 w-3.5 text-emerald-400" />,
        tone: "bg-emerald-500/15 border-emerald-500/30",
      };
    case "folder_created":
      return {
        ...base,
        icon: <FolderPlus className="h-3.5 w-3.5 text-amber-400" />,
        tone: "bg-amber-500/15 border-amber-500/30",
      };
    case "bulk_upload":
      return {
        ...base,
        icon: <UploadCloud className="h-3.5 w-3.5 text-cyan-400" />,
        tone: "bg-cyan-500/15 border-cyan-500/30",
      };
    case "code_executed":
      return {
        ...base,
        statusLabel,
        icon: <Play className="h-3.5 w-3.5 text-emerald-400" />,
        tone:
          statusLabel === "Failed"
            ? "bg-amber-500/15 border-amber-500/30"
            : "bg-emerald-500/15 border-emerald-500/30",
      };
    case "password_changed":
    case "password_reset":
      return {
        ...base,
        statusLabel,
        icon: <KeyRound className="h-3.5 w-3.5 text-violet-400" />,
        tone: "bg-violet-500/15 border-violet-500/30",
      };
    case "admin_user_updated":
    case "admin_bootstrapped":
      return {
        ...base,
        icon: <Shield className="h-3.5 w-3.5 text-amber-400" />,
        tone: "bg-amber-500/15 border-amber-500/30",
      };
    default:
      return {
        ...base,
        icon: <CheckCircle2 className="h-3.5 w-3.5 text-slate-300" />,
        tone: "bg-white/[0.06] border-white/10",
      };
  }
}

export function summarizeDevice(ua?: string | null): string {
  if (!ua) return "Unknown Device";
  const browser = ua.includes("Edg")
    ? "Edge"
    : ua.includes("Chrome")
    ? "Chrome"
    : ua.includes("Firefox")
    ? "Firefox"
    : ua.includes("Safari")
    ? "Safari"
    : "Browser";
  const os = ua.includes("Windows")
    ? "Windows"
    : ua.includes("Mac")
    ? "macOS"
    : ua.includes("Linux")
    ? "Linux"
    : ua.includes("Android")
    ? "Android"
    : ua.includes("iPhone") || ua.includes("iPad")
    ? "iOS"
    : "Device";
  return `${browser} / ${os}`;
}

export function formatAuthEventLabel(eventType: string): string {
  switch (eventType) {
    case "login":
      return "Login";
    case "google_login":
      return "Google Login";
    case "login_failed":
      return "Failed Login";
    case "logout":
      return "Logout";
    case "session_revoked":
      return "Session Signed Out";
    default:
      return "Sign-in Activity";
  }
}

export function formatAuditActionLabel(action: string): string {
  switch (action) {
    case "admin_login":
      return "Admin Login";
    case "admin_provisioned":
      return "Admin Provisioned";
    case "user_viewed":
      return "Account Viewed";
    case "user_role_changed":
      return "Role Changed";
    case "user_status_changed":
      return "Status Changed";
    case "password_reset_triggered":
      return "Password Reset Triggered";
    case "force_password_change_set":
      return "Password Update Policy";
    case "sessions_revoked":
      return "Sessions Revoked";
    case "user_projects_viewed":
      return "Project Files Listed";
    case "user_file_viewed":
      return "File Content Inspected";
    default:
      return "Admin Action";
  }
}
