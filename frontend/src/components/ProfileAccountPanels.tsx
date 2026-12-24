import React from "react";
import { AlertTriangle, KeyRound, Mail, Monitor, Moon, Sun } from "lucide-react";
import { Avatar, Badge, Button, SurfaceCard } from "./ui/Primitives";
import { formatLocalDateTime, formatRelativeTime, summarizeDevice } from "../utils/activityLabels";
import type { DashboardTab } from "./profileTypes";
import type { DashboardData } from "../types";

interface ProfileAccountPanelsProps {
  tab: DashboardTab;
  data: DashboardData;
  browserTz: string;
  isDark: boolean;
  fontSize: number;
  onSetTheme: (dark: boolean) => void;
  onChangeFontSize: (size: number) => void;
  editName: string;
  setEditName: React.Dispatch<React.SetStateAction<string>>;
  editUsername: string;
  setEditUsername: React.Dispatch<React.SetStateAction<string>>;
  editProfession: string;
  setEditProfession: React.Dispatch<React.SetStateAction<string>>;
  editAvatar: string;
  setEditAvatar: React.Dispatch<React.SetStateAction<string>>;
  savingProfile: boolean;
  handleSaveProfile: (event: React.FormEvent) => Promise<void>;
  handleAvatarUpload: (event: React.ChangeEvent<HTMLInputElement>) => void;
  handleResendVerification: () => Promise<void>;
  verifyTokenInput: string;
  setVerifyTokenInput: React.Dispatch<React.SetStateAction<string>>;
  handleVerifyToken: (event: React.FormEvent) => Promise<void>;
  curPw: string;
  setCurPw: React.Dispatch<React.SetStateAction<string>>;
  newPw: string;
  setNewPw: React.Dispatch<React.SetStateAction<string>>;
  pwStrength: { score: number; label: string; color: string };
  handleChangePassword: (event: React.FormEvent) => Promise<void>;
  handleRevokeSession: (sessionId: string) => Promise<void>;
  delConfirm: string;
  setDelConfirm: React.Dispatch<React.SetStateAction<string>>;
  delPassword: string;
  setDelPassword: React.Dispatch<React.SetStateAction<string>>;
  handleDeleteAccount: (event: React.FormEvent) => Promise<void>;
}

export const ProfileAccountPanels: React.FC<ProfileAccountPanelsProps> = (props) => {
  const {
    tab, data, browserTz, isDark, fontSize, onSetTheme, onChangeFontSize,
    editName, setEditName, editUsername, setEditUsername, editProfession, setEditProfession,
    editAvatar, setEditAvatar, savingProfile, handleSaveProfile, handleAvatarUpload,
    handleResendVerification, verifyTokenInput, setVerifyTokenInput, handleVerifyToken,
    curPw, setCurPw, newPw, setNewPw, pwStrength, handleChangePassword, handleRevokeSession,
    delConfirm, setDelConfirm, delPassword, setDelPassword, handleDeleteAccount,
  } = props;

  return (
    <>
              {/* ACCOUNT SETTINGS */}
              {tab === "settings" && (
                <div className="space-y-5 animate-fade-in">
                  <SurfaceCard className="p-6">
                    <form onSubmit={handleSaveProfile} className="space-y-5">
                      <div className="flex items-center justify-between">
                        <div>
                          <h2 className="text-base font-bold text-foreground">Personal Information</h2>
                          <p className="text-xs text-muted-foreground">Update your profile details and avatar.</p>
                        </div>
                        <Avatar name={editName || data.user.name} src={editAvatar || data.user.avatar_url} size="md" />
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                          <label htmlFor="profile-full-name" className="block text-xs text-muted-foreground mb-1.5">Full Name</label>
                          <input
                            id="profile-full-name"
                            type="text"
                            required
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            className="w-full rounded-xl border border-border/10 bg-card/[0.03] px-3.5 py-2 text-xs text-foreground focus:border-primary focus:outline-none"
                          />
                        </div>
                        <div>
                          <label htmlFor="profile-username" className="block text-xs text-muted-foreground mb-1.5">Username</label>
                          <input
                            id="profile-username"
                            type="text"
                            required
                            value={editUsername}
                            onChange={(e) => setEditUsername(e.target.value)}
                            className="w-full rounded-xl border border-border/10 bg-card/[0.03] px-3.5 py-2 text-xs text-foreground focus:border-primary focus:outline-none"
                          />
                        </div>
                        <div>
                          <label htmlFor="profile-profession" className="block text-xs text-muted-foreground mb-1.5">Profession / Bio</label>
                          <input
                            id="profile-profession"
                            type="text"
                            value={editProfession}
                            onChange={(e) => setEditProfession(e.target.value)}
                            className="w-full rounded-xl border border-border/10 bg-card/[0.03] px-3.5 py-2 text-xs text-foreground focus:border-primary focus:outline-none"
                          />
                        </div>
                        <div>
                          <label htmlFor="profile-avatar-url" className="block text-xs text-muted-foreground mb-1.5">Avatar URL or Upload</label>
                          <div className="flex gap-2">
                            <input
                              id="profile-avatar-url"
                              type="text"
                              placeholder="https://..."
                              value={editAvatar}
                              onChange={(e) => setEditAvatar(e.target.value)}
                              className="flex-1 rounded-xl border border-border/10 bg-card/[0.03] px-3.5 py-2 text-xs text-foreground focus:border-primary focus:outline-none"
                            />
                            <label className="cursor-pointer rounded-xl border border-border/10 bg-card/[0.06] hover:bg-card/[0.1] px-3 py-2 text-xs text-foreground flex items-center">
                              Upload
                              <input type="file" accept="image/*" className="hidden" onChange={handleAvatarUpload} />
                            </label>
                          </div>
                        </div>
                      </div>

                      <Button type="submit" variant="primary" size="sm" disabled={savingProfile}>
                        {savingProfile ? "Saving..." : "Save Profile"}
                      </Button>
                    </form>
                  </SurfaceCard>

                  <SurfaceCard className="p-6 space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Mail className="h-4 w-4 text-primary" />
                        <h3 className="text-sm font-semibold text-foreground">Email Verification</h3>
                      </div>
                      {data.user.email_verified ? (
                        <Badge tone="emerald">Verified</Badge>
                      ) : (
                        <Button variant="primary" size="xs" onClick={handleResendVerification}>
                          Send Verification Link
                        </Button>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Registered email: <span className="text-foreground">{data.user.email}</span>
                    </p>
                    {!data.user.email_verified && (
                      <form onSubmit={handleVerifyToken} className="flex gap-2 pt-1">
                        <input
                          type="text"
                          required
                          placeholder="Paste verification token"
                          value={verifyTokenInput}
                          onChange={(e) => setVerifyTokenInput(e.target.value)}
                          className="flex-1 rounded-xl border border-border/10 bg-card/[0.03] px-3 py-2 text-xs text-foreground focus:outline-none"
                        />
                        <Button type="submit" variant="secondary" size="sm">
                          Verify
                        </Button>
                      </form>
                    )}
                  </SurfaceCard>

                  <SurfaceCard className="p-6 space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <h3 className="text-sm font-semibold text-foreground">Appearance & IDE Preferences</h3>
                        <p className="text-xs text-muted-foreground">
                          Choose your preferred workspace theme and editor font size. Saved automatically in this browser.
                        </p>
                      </div>
                      <div className="flex items-center gap-1 rounded-lg border border-border bg-muted/60 px-2 py-1 text-xs shrink-0">
                        <span className="text-[11px] text-muted-foreground mr-1">Font</span>
                        <button
                          type="button"
                          onClick={() => onChangeFontSize(Math.max(11, fontSize - 1))}
                          aria-label="Decrease font size"
                          className="px-1.5 rounded hover:bg-accent hover:text-foreground"
                        >
                          A-
                        </button>
                        <span className="px-1 font-mono text-primary font-semibold">{fontSize}px</span>
                        <button
                          type="button"
                          onClick={() => onChangeFontSize(Math.min(22, fontSize + 1))}
                          aria-label="Increase font size"
                          className="px-1.5 rounded hover:bg-accent hover:text-foreground"
                        >
                          A+
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <button
                        type="button"
                        aria-pressed={isDark}
                        onClick={() => onSetTheme(true)}
                        className={`rounded-xl border p-3.5 text-left transition ${
                          isDark
                            ? "border-primary bg-primary/10 ring-1 ring-primary/40"
                            : "border-border bg-background/50 hover:border-primary/40 hover:bg-muted/40"
                        }`}
                      >
                        <div className="mb-2.5 flex h-9 items-center gap-1.5 rounded-lg border border-border/60 bg-[#0F1115] p-1.5">
                          <div className="h-full w-4 rounded bg-[#1C2128]" />
                          <div className="h-full flex-1 rounded bg-[#1C2128]" />
                          <div className="h-4 w-4 rounded-full bg-[#FF9900]" />
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
                            <Moon className="h-3.5 w-3.5 text-primary" />
                            <span>Dark</span>
                          </span>
                          {isDark && (
                            <span className="rounded bg-primary px-1.5 py-0.5 text-[9px] font-bold uppercase text-primary-foreground">
                              Active
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-[11px] text-muted-foreground leading-snug">
                          Deep charcoal console panels with crisp orange accents.
                        </p>
                      </button>

                      <button
                        type="button"
                        aria-pressed={!isDark}
                        onClick={() => onSetTheme(false)}
                        className={`rounded-xl border p-3.5 text-left transition ${
                          !isDark
                            ? "border-primary bg-primary/10 ring-1 ring-primary/40"
                            : "border-border bg-background/50 hover:border-primary/40 hover:bg-muted/40"
                        }`}
                      >
                        <div className="mb-2.5 flex h-9 items-center gap-1.5 rounded-lg border border-border/60 bg-[#F5F7FC] p-1.5">
                          <div className="h-full w-4 rounded bg-white border border-slate-200" />
                          <div className="h-full flex-1 rounded bg-white border border-slate-200" />
                          <div className="h-4 w-4 rounded-full bg-[#6A49EB]" />
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
                            <Sun className="h-3.5 w-3.5 text-warning" />
                            <span>Light</span>
                          </span>
                          {!isDark && (
                            <span className="rounded bg-primary px-1.5 py-0.5 text-[9px] font-bold uppercase text-primary-foreground">
                              Active
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-[11px] text-muted-foreground leading-snug">
                          Bright, clean, high-clarity light workspace theme.
                        </p>
                      </button>
                    </div>
                  </SurfaceCard>
                </div>
              )}

              {/* SECURITY & SESSIONS */}
              {tab === "security" && (
                <div className="space-y-5 animate-fade-in">
                  <SurfaceCard className="p-6">
                    <form onSubmit={handleChangePassword} className="space-y-4">
                      <div className="flex items-center gap-2">
                        <KeyRound className="h-4 w-4 text-primary" />
                        <h2 className="text-sm font-bold text-foreground">Change Password</h2>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <input
                          type="password"
                          required
                          placeholder="Current password"
                          value={curPw}
                          onChange={(e) => setCurPw(e.target.value)}
                          className="rounded-xl border border-border/10 bg-card/[0.03] px-3.5 py-2 text-xs text-foreground focus:border-primary focus:outline-none"
                        />
                        <input
                          type="password"
                          required
                          minLength={8}
                          placeholder="New password (min 8 chars)"
                          value={newPw}
                          onChange={(e) => setNewPw(e.target.value)}
                          className="rounded-xl border border-border/10 bg-card/[0.03] px-3.5 py-2 text-xs text-foreground focus:border-primary focus:outline-none"
                        />
                      </div>
                      {newPw && (
                        <div className="grid grid-cols-4 gap-1.5 max-w-xs">
                          {[1, 2, 3, 4].map((i) => (
                            <div
                              key={i}
                              className={`h-1 rounded-full ${pwStrength.score >= i ? pwStrength.color : "bg-card/10"}`}
                            />
                          ))}
                        </div>
                      )}
                      <Button type="submit" variant="primary" size="sm">
                        Update Password
                      </Button>
                    </form>
                  </SurfaceCard>

                  <SurfaceCard className="p-6 space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Monitor className="h-4 w-4 text-info" />
                        <h3 className="text-sm font-bold text-foreground">Active Sessions</h3>
                      </div>
                      <Badge tone="slate">{data.active_sessions.length} active</Badge>
                    </div>
                    <div className="space-y-2">
                      {data.active_sessions.map((s) => (
                        <div
                          key={s.id}
                          className="flex items-center justify-between rounded-xl border border-border/[0.07] bg-card/[0.02] px-4 py-3 text-xs"
                        >
                          <div className="min-w-0 pr-3">
                            <div className="flex items-center gap-2">
                              <span className="font-semibold text-foreground">{summarizeDevice(s.user_agent)}</span>
                              {s.is_current && <Badge tone="emerald">Current Session</Badge>}
                            </div>
                            <div className="text-[11px] text-muted-foreground mt-0.5">
                              Signed in {formatLocalDateTime(s.created_at, browserTz)} · Last active{" "}
                              {formatRelativeTime(s.last_seen_at)}
                            </div>
                          </div>
                          {!s.is_current && (
                            <Button
                              variant="secondary"
                              size="xs"
                              onClick={() => handleRevokeSession(s.id)}
                              className="hover:border-destructive/40 hover:text-destructive"
                            >
                              Sign out
                            </Button>
                          )}
                        </div>
                      ))}
                    </div>
                  </SurfaceCard>

                  <SurfaceCard className="p-6 border-destructive/30 bg-destructive/10 space-y-3">
                    <div className="flex items-center gap-2 text-destructive">
                      <AlertTriangle className="h-4 w-4" />
                      <h3 className="text-sm font-bold">Danger Zone — Delete Account</h3>
                    </div>
                    <p className="text-xs text-muted-foreground leading-relaxed">
                      Permanently deletes your account, all projects, files, folders, and sessions. Type{" "}
                      <span className="font-mono text-destructive">DELETE</span> to confirm.
                    </p>
                    <form onSubmit={handleDeleteAccount} className="space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <input
                          type="text"
                          required
                          placeholder='Type "DELETE"'
                          value={delConfirm}
                          onChange={(e) => setDelConfirm(e.target.value)}
                          className="rounded-xl border border-destructive/30 bg-editor px-3.5 py-2 text-xs text-foreground focus:outline-none"
                        />
                        {data.user.auth_provider === "email" && (
                          <input
                            type="password"
                            required
                            placeholder="Confirm current password"
                            value={delPassword}
                            onChange={(e) => setDelPassword(e.target.value)}
                            className="rounded-xl border border-destructive/30 bg-editor px-3.5 py-2 text-xs text-foreground focus:outline-none"
                          />
                        )}
                      </div>
                      <Button type="submit" variant="danger" size="sm">
                        Delete My Account Permanently
                      </Button>
                    </form>
                  </SurfaceCard>
                </div>
              )}
    </>
  );
};
