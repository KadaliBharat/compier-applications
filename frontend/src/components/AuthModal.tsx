import React, { useEffect, useState } from "react";
import {
  ArrowRight,
  Briefcase,
  CheckCircle2,
  Eye,
  EyeOff,
  FolderTree,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  ShieldCheck,
  Terminal,
  User as UserIcon,
  X,
} from "lucide-react";
import { api } from "../api";
import { AuthProviders, User } from "../types";
import { BrandLogo } from "./ui/BrandLogo";
import { Badge, evaluatePasswordStrength } from "./ui/Primitives";

export type AuthMode = "register" | "login" | "forgot" | "reset";

interface AuthModalProps {
  isOpen: boolean;
  initialMode?: AuthMode;
  initialResetToken?: string;
  providers: AuthProviders;
  onClose: () => void;
  onAuthSuccess: (user: User) => void;
}

export const AuthModal: React.FC<AuthModalProps> = ({
  isOpen,
  initialMode = "login",
  initialResetToken = "",
  providers,
  onClose,
  onAuthSuccess,
}) => {
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [profession, setProfession] = useState("");
  const [resetToken, setResetToken] = useState(initialResetToken);
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [acceptedTerms, setAcceptedTerms] = useState(true);
  const [legalDialog, setLegalDialog] = useState<"terms" | "privacy" | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  useEffect(() => {
    setMode(initialMode);
    setResetToken(initialResetToken);
    setError(null);
    setInfoMsg(null);
    setPassword("");
    setConfirmPassword("");
  }, [initialMode, initialResetToken, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const strength = evaluatePasswordStrength(password);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMsg(null);

    if (mode === "register") {
      if (password !== confirmPassword) {
        setError("Passwords do not match.");
        return;
      }
      if (!acceptedTerms) {
        setError("Please accept the Terms of Service and Privacy Policy.");
        return;
      }
    }

    setLoading(true);
    try {
      if (mode === "register") {
        const res = await api.registerEmail({
          name: name.trim(),
          email: email.trim(),
          password,
          profession: profession.trim() || "Student / Developer",
        });
        if (rememberMe) localStorage.setItem("codz_last_email", email.trim());
        onAuthSuccess(res.user);
      } else if (mode === "login") {
        const res = await api.loginEmail({
          email: email.trim(),
          password,
        });
        if (rememberMe) localStorage.setItem("codz_last_email", email.trim());
        else localStorage.removeItem("codz_last_email");
        onAuthSuccess(res.user);
      } else if (mode === "forgot") {
        const res = await api.forgotPassword(email.trim());
        setInfoMsg(res.message);
      } else if (mode === "reset") {
        await api.resetPassword(resetToken.trim(), password);
        setInfoMsg("Password reset successful! Sign in with your new password.");
        setPassword("");
        setMode("login");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed");
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleClick = async () => {
    setError(null);
    if (!providers.google_oauth) {
      setError(
        "Google OAuth is not configured on this server yet. Use your Gmail address with a Codz password below."
      );
      return;
    }
    try {
      const { auth_url } = await api.getGoogleAuthUrl();
      window.location.href = auth_url;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start Google sign-in");
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#05070c]/90 backdrop-blur-md p-3 sm:p-6 overflow-y-auto animate-fade-in">
      {/* Ambient Mesh Glow */}
      <div
        className="pointer-events-none fixed inset-0"
        style={{
          background:
            "radial-gradient(circle at 15% 20%, rgba(99, 102, 241, 0.18), transparent 40%), radial-gradient(circle at 85% 80%, rgba(34, 211, 238, 0.14), transparent 40%)",
        }}
      />

      <div className="relative w-full max-w-5xl rounded-3xl border border-white/10 bg-[#0b0e16]/95 shadow-2xl overflow-hidden grid grid-cols-1 lg:grid-cols-12 animate-scale-in">
        {/* Close button */}
        <button
          type="button"
          onClick={onClose}
          title="Close and continue in Guest Editor"
          className="absolute right-4 top-4 z-20 rounded-xl border border-white/10 bg-white/[0.04] p-2 text-slate-400 hover:bg-white/[0.1] hover:text-white transition"
        >
          <X className="h-4 w-4" />
        </button>

        {/* Left Developer Showcase Column */}
        <div className="hidden lg:flex lg:col-span-6 flex-col justify-between p-9 bg-gradient-to-br from-[#0e1322] via-[#0b0f1a] to-[#080b12] border-r border-white/[0.07] relative overflow-hidden">
          <div className="bg-dev-grid absolute inset-0 opacity-60 pointer-events-none" />
          <div className="relative z-10 space-y-6">
            <BrandLogo size="lg" />
            <div>
              <Badge tone="cyan" className="mb-3">
                OpenJDK 21 · Python 3 · Linux Sandbox
              </Badge>
              <h1 className="text-3xl font-extrabold tracking-tight text-white leading-tight">
                Code, compile &amp; organize projects in the cloud.
              </h1>
              <p className="mt-2.5 text-sm text-slate-400 leading-relaxed">
                A distraction-free developer environment with nested folders, Monaco IntelliSense, live interactive stdin, and isolated execution.
              </p>
            </div>

            {/* Simulated Live Code Card */}
            <div className="rounded-2xl border border-white/10 bg-[#07090e]/95 shadow-2xl overflow-hidden">
              <div className="flex items-center justify-between px-4 py-2.5 border-b border-white/[0.07] bg-white/[0.02]">
                <div className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full bg-rose-500/80" />
                  <span className="h-2.5 w-2.5 rounded-full bg-amber-500/80" />
                  <span className="h-2.5 w-2.5 rounded-full bg-emerald-500/80" />
                  <span className="ml-2 font-mono text-[11px] text-slate-400">src/Main.java</span>
                </div>
                <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-400">
                  Exit 0 · 84ms
                </span>
              </div>
              <pre className="p-4 font-mono text-[12px] leading-relaxed text-slate-300 overflow-hidden">
                <span className="text-violet-400">public class</span>{" "}
                <span className="text-cyan-300">Main</span> {"{\n"}
                {"    "}
                <span className="text-violet-400">public static void</span>{" "}
                <span className="text-indigo-300">main</span>(String[] args) {"{\n"}
                {"        "}System.out.println(<span className="text-emerald-300">"Hello, World!"</span>);{"\n"}
                {"        "}System.out.println(<span className="text-emerald-300">"Welcome to Codz!"</span>);{"\n"}
                {"    }\n}"}
              </pre>
              <div className="border-t border-white/[0.07] bg-emerald-500/[0.04] px-4 py-2 font-mono text-[11px] leading-relaxed text-emerald-300">
                <div>&gt; Hello, World!</div>
                <div>&gt; Welcome to Codz!</div>
              </div>
            </div>
          </div>

          <div className="relative z-10 grid grid-cols-3 gap-3 pt-6 border-t border-white/[0.07]">
            {[
              { icon: <FolderTree className="h-4 w-4 text-indigo-400" />, label: "Nested Folders" },
              { icon: <Terminal className="h-4 w-4 text-cyan-400" />, label: "Live Stdin" },
              { icon: <ShieldCheck className="h-4 w-4 text-emerald-400" />, label: "bwrap Sandbox" },
            ].map((item) => (
              <div key={item.label} className="flex items-center gap-2 text-xs text-slate-300">
                {item.icon}
                <span>{item.label}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Right Auth Form Column */}
        <div className="lg:col-span-6 p-6 sm:p-9 flex flex-col justify-center">
          <div className="lg:hidden mb-5">
            <BrandLogo size="md" />
          </div>

          <div className="mb-5">
            <h2 className="text-2xl font-bold text-white tracking-tight">
              {mode === "register" && "Create your Codz account"}
              {mode === "login" && "Welcome back"}
              {mode === "forgot" && "Reset your password"}
              {mode === "reset" && "Choose a new password"}
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              {mode === "register"
                ? "Register with Gmail/email and a Codz-specific password (never enter your Gmail password)."
                : mode === "login"
                ? "Sign in to access your cloud projects, folders, and sandboxed compiler."
                : mode === "forgot"
                ? "Enter your account email and we will issue a single-use reset link."
                : "Enter your reset token and choose a strong new password."}
            </p>
          </div>

          {(mode === "register" || mode === "login") && (
            <>
              <div className="grid grid-cols-2 gap-1 rounded-xl bg-white/[0.04] p-1 border border-white/[0.08] mb-4 text-xs font-medium">
                <button
                  type="button"
                  onClick={() => {
                    setMode("login");
                    setError(null);
                    setInfoMsg(null);
                  }}
                  className={`rounded-lg py-2 transition ${
                    mode === "login"
                      ? "bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode("register");
                    setError(null);
                    setInfoMsg(null);
                  }}
                  className={`rounded-lg py-2 transition ${
                    mode === "register"
                      ? "bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  Create Account
                </button>
              </div>

              <button
                type="button"
                onClick={handleGoogleClick}
                className="w-full flex items-center justify-center gap-2.5 rounded-xl border border-white/10 bg-white/[0.04] hover:bg-white/[0.08] px-4 py-2.5 text-xs font-semibold text-slate-100 transition mb-4"
              >
                <svg className="h-4 w-4" viewBox="0 0 24 24">
                  <path fill="#EA4335" d="M12 5c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 1.09 14.97 0 12 0 7.31 0 3.25 2.69 1.27 6.61l3.67 2.84C5.8 6.86 8.64 5 12 5z" />
                  <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58l3.71 2.88c2.17-2 3.71-4.95 3.71-8.7z" />
                  <path fill="#FBBC05" d="M4.94 14.55c-.22-.66-.35-1.36-.35-2.05s.13-1.39.35-2.05L1.27 7.61C.46 9.23 0 11.06 0 12.5s.46 3.27 1.27 4.89l3.67-2.84z" />
                  <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.71-2.88c-1.08.72-2.45 1.16-4.22 1.16-3.36 0-6.2-1.86-7.06-4.45L1.27 17.76C3.25 21.69 7.31 24 12 24z" />
                </svg>
                Continue with Google
              </button>

              <div className="relative flex items-center gap-3 mb-4">
                <div className="border-t border-white/[0.08] flex-1" />
                <span className="text-[10px] uppercase tracking-widest text-slate-500 whitespace-nowrap shrink-0">
                  or with email
                </span>
                <div className="border-t border-white/[0.08] flex-1" />
              </div>
            </>
          )}

          {mode === "forgot" && !providers.smtp_configured && !error && (
            <div className="mb-4 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
              Email delivery (SMTP) is not configured on this server yet. Contact the administrator to configure Amazon SES or SMTP settings.
            </div>
          )}

          {error && (
            <div className="mb-4 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300">
              {error}
            </div>
          )}
          {infoMsg && (
            <div className="mb-4 flex items-start gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-300">
              <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{infoMsg}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-3">
            {mode === "register" && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="relative">
                  <UserIcon className="absolute left-3.5 top-3 h-4 w-4 text-slate-500" />
                  <input
                    type="text"
                    required
                    placeholder="Full Name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full rounded-xl border border-white/10 bg-white/[0.03] pl-10 pr-3 py-2.5 text-xs text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div className="relative">
                  <Briefcase className="absolute left-3.5 top-3 h-4 w-4 text-slate-500" />
                  <input
                    type="text"
                    placeholder="Role (e.g. Student)"
                    value={profession}
                    onChange={(e) => setProfession(e.target.value)}
                    className="w-full rounded-xl border border-white/10 bg-white/[0.03] pl-10 pr-3 py-2.5 text-xs text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>
            )}

            {mode !== "reset" && (
              <div className="relative">
                <Mail className="absolute left-3.5 top-3 h-4 w-4 text-slate-500" />
                <input
                  type="email"
                  required
                  placeholder="Gmail / Email address"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-xl border border-white/10 bg-white/[0.03] pl-10 pr-3.5 py-2.5 text-xs text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                />
              </div>
            )}

            {mode === "reset" && (
              <div className="relative">
                <KeyRound className="absolute left-3.5 top-3 h-4 w-4 text-slate-500" />
                <input
                  type="text"
                  required
                  placeholder="Reset token"
                  value={resetToken}
                  onChange={(e) => setResetToken(e.target.value)}
                  className="w-full rounded-xl border border-white/10 bg-white/[0.03] pl-10 pr-3.5 py-2.5 text-xs text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                />
              </div>
            )}

            {mode !== "forgot" && (
              <div className="space-y-2">
                <div className="relative">
                  <Lock className="absolute left-3.5 top-3 h-4 w-4 text-slate-500" />
                  <input
                    type={showPassword ? "text" : "password"}
                    required
                    minLength={mode === "register" || mode === "reset" ? 8 : 1}
                    placeholder={
                      mode === "register"
                        ? "Create Codz password (min 8 chars)"
                        : mode === "reset"
                        ? "New password (min 8 chars)"
                        : "Password"
                    }
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full rounded-xl border border-white/10 bg-white/[0.03] pl-10 pr-10 py-2.5 text-xs text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    className="absolute right-3 top-2.5 text-slate-500 hover:text-slate-200"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>

                {(mode === "register" || mode === "reset") && password.length > 0 && (
                  <div className="space-y-1 px-0.5">
                    <div className="grid grid-cols-4 gap-1.5">
                      {[1, 2, 3, 4].map((idx) => (
                        <div
                          key={idx}
                          className={`h-1 rounded-full transition-all ${
                            strength.score >= idx ? strength.color : "bg-white/10"
                          }`}
                        />
                      ))}
                    </div>
                    <div className="flex justify-between text-[10px] text-slate-400">
                      <span>Password strength: {strength.label}</span>
                      <span>Use 12+ chars, symbols &amp; mixed case</span>
                    </div>
                  </div>
                )}

                {mode === "register" && (
                  <div className="relative">
                    <Lock className="absolute left-3.5 top-3 h-4 w-4 text-slate-500" />
                    <input
                      type={showPassword ? "text" : "password"}
                      required
                      minLength={8}
                      placeholder="Confirm password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      className="w-full rounded-xl border border-white/10 bg-white/[0.03] pl-10 pr-3.5 py-2.5 text-xs text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                )}
              </div>
            )}

            {mode === "login" && (
              <div className="flex items-center justify-between text-xs pt-0.5">
                <label className="inline-flex items-center gap-2 text-slate-400 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                    className="rounded border-white/20 bg-white/5 text-indigo-500 focus:ring-indigo-500"
                  />
                  Keep session (HttpOnly)
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setMode("forgot");
                    setError(null);
                    setInfoMsg(null);
                  }}
                  className="text-indigo-400 hover:text-indigo-300 font-medium"
                >
                  Forgot password?
                </button>
              </div>
            )}

            {mode === "register" && (
              <label className="flex items-start gap-2 text-[11px] text-slate-400 cursor-pointer select-none pt-1">
                <input
                  type="checkbox"
                  checked={acceptedTerms}
                  onChange={(e) => setAcceptedTerms(e.target.checked)}
                  className="mt-0.5 rounded border-white/20 bg-white/5 text-indigo-500"
                />
                <span>
                  I agree to the{" "}
                  <button
                    type="button"
                    onClick={() => setLegalDialog("terms")}
                    className="text-indigo-400 hover:underline"
                  >
                    Terms of Service
                  </button>{" "}
                  and{" "}
                  <button
                    type="button"
                    onClick={() => setLegalDialog("privacy")}
                    className="text-indigo-400 hover:underline"
                  >
                    Privacy Policy
                  </button>
                  . An email verification link will be issued.
                </span>
              </label>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-500 hover:to-violet-500 disabled:opacity-50 py-2.5 text-xs font-semibold text-white shadow-glow transition active:scale-[0.99]"
            >
              {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {loading
                ? "Authenticating..."
                : mode === "register"
                ? "Create Cloud Account"
                : mode === "login"
                ? "Sign In to Workspace"
                : mode === "forgot"
                ? "Send Reset Instructions"
                : "Update Password"}
            </button>
          </form>

          {(mode === "forgot" || mode === "reset" || mode === "login") && (
            <div className="mt-3.5 flex items-center justify-between text-[11px] text-slate-400">
              {mode === "login" ? (
                <>
                  <span>
                    New to Codz?{" "}
                    <button
                      type="button"
                      onClick={() => setMode("register")}
                      className="text-indigo-400 hover:text-indigo-300 font-medium"
                    >
                      Create an account
                    </button>
                  </span>
                  <button
                    type="button"
                    onClick={() => setMode("reset")}
                    className="hover:text-white"
                  >
                    Have a reset token?
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setMode("login");
                    setError(null);
                    setInfoMsg(null);
                  }}
                  className="text-indigo-400 hover:text-indigo-300 font-medium"
                >
                  Back to Sign In
                </button>
              )}
            </div>
          )}

          <div className="mt-5 pt-4 border-t border-white/[0.08] flex items-center justify-between gap-2">
            <span className="text-[11px] text-slate-500">
              Guest mode edits locally in browser only.
            </span>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/[0.04] hover:bg-white/[0.08] px-3 py-1.5 text-[11px] font-medium text-slate-200 transition shrink-0"
            >
              Guest Editor
              <ArrowRight className="h-3 w-3" />
            </button>
          </div>
        </div>
      </div>

      {/* Inline Terms / Privacy Dialog */}
      {legalDialog && (
        <div
          onClick={() => setLegalDialog(null)}
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-white/10 bg-[#0f131d] p-6 space-y-3 shadow-2xl"
          >
            <h3 className="text-sm font-bold text-white">
              {legalDialog === "terms" ? "Codz Terms of Service" : "Codz Privacy Policy"}
            </h3>
            <p className="text-xs text-slate-400 leading-relaxed">
              {legalDialog === "terms"
                ? "Codz provides sandboxed Java 21 and Python 3 practice workspaces. Do not submit abusive workloads, crypto-miners, or network attacks. Accounts and projects are isolated per user."
                : "Your email is used solely for authentication, verification, and password recovery. Passwords are hashed with bcrypt, and sessions use HttpOnly cookies. We never ask for your Gmail password."}
            </p>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setLegalDialog(null)}
                className="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-medium text-white"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
