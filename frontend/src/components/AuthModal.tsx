import React, { useState } from "react";
import { Briefcase, Code2, Lock, Mail, Sparkles, User as UserIcon, X, ArrowRight } from "lucide-react";
import { api } from "../api";
import { AuthProviders, User } from "../types";

interface AuthModalProps {
  isOpen: boolean;
  providers: AuthProviders;
  onClose: () => void;
  onAuthSuccess: (token: string, user: User) => void;
}

type Mode = "register" | "login" | "quick-register" | "quick-login";

export const AuthModal: React.FC<AuthModalProps> = ({
  isOpen,
  providers,
  onClose,
  onAuthSuccess,
}) => {
  const [mode, setMode] = useState<Mode>("register");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [username, setUsername] = useState("");
  const [profession, setProfession] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      if (mode === "register") {
        const res = await api.registerEmail({
          name: name.trim(),
          email: email.trim(),
          password,
          profession: profession.trim() || "Student / Developer",
        });
        onAuthSuccess(res.access_token, res.user);
      } else if (mode === "login") {
        const res = await api.loginEmail({
          email: email.trim(),
          password,
        });
        onAuthSuccess(res.access_token, res.user);
      } else if (mode === "quick-register") {
        const res = await api.registerQuick({
          name: name.trim(),
          username: username.trim() || undefined,
          profession: profession.trim() || "Learner",
        });
        onAuthSuccess(res.access_token, res.user);
      } else {
        const res = await api.loginQuick({ username: username.trim() });
        onAuthSuccess(res.access_token, res.user);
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
        "Google Sign-In is not configured yet. Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in backend/.env, or use Email/Password or Quick Account below."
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

  const isQuick = mode === "quick-register" || mode === "quick-login";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#040814]/90 backdrop-blur-md p-4 overflow-y-auto">
      {/* Radial blue ambient glow matching Codz aesthetic */}
      <div
        className="pointer-events-none fixed inset-0 opacity-60"
        style={{
          background:
            "radial-gradient(circle at 20% 20%, rgba(37, 99, 235, 0.25), transparent 45%), radial-gradient(circle at 80% 80%, rgba(29, 78, 216, 0.25), transparent 45%)",
        }}
      />

      <div className="relative w-full max-w-md rounded-2xl border border-slate-800 bg-[#0d1323]/95 p-6 sm:p-8 shadow-2xl">
        <button
          onClick={onClose}
          title="Close and continue as Guest"
          className="absolute right-4 top-4 rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white transition"
        >
          <X className="h-5 w-5" />
        </button>

        {/* Brand header */}
        <div className="flex flex-col items-center text-center mb-6">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-blue-600/20 border border-blue-500/40 text-blue-400">
            <Code2 className="h-6 w-6" />
          </div>
          <h2 className="text-2xl font-bold text-white tracking-tight">
            {mode === "register" && "Create an account"}
            {mode === "login" && "Welcome back"}
            {mode === "quick-register" && "Quick Account (No Email)"}
            {mode === "quick-login" && "Sign in with Username"}
          </h2>
          <p className="mt-1 text-xs text-slate-400">
            {isQuick
              ? "Save files & folders to your workspace without Gmail or password"
              : "Save your Java & Python files and folders across sessions"}
          </p>
        </div>

        {/* Mode Switcher */}
        <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-slate-900/90 p-1 border border-slate-800 mb-5 text-xs font-medium">
          <button
            type="button"
            onClick={() => {
              setMode(isQuick ? "register" : mode);
              if (isQuick) setMode("register");
              setError(null);
            }}
            className={`rounded-lg py-2 transition ${
              !isQuick
                ? "bg-blue-600 text-white shadow"
                : "text-slate-400 hover:text-white"
            }`}
          >
            With Email & Password
          </button>
          <button
            type="button"
            onClick={() => {
              setMode("quick-register");
              setError(null);
            }}
            className={`rounded-lg py-2 transition flex items-center justify-center gap-1 ${
              isQuick
                ? "bg-blue-600 text-white shadow"
                : "text-slate-400 hover:text-white"
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            Without Email
          </button>
        </div>

        {/* Google Sign In */}
        {!isQuick && (
          <>
            <button
              type="button"
              onClick={handleGoogleClick}
              className="w-full flex items-center justify-center gap-2.5 rounded-xl border border-slate-700 bg-slate-900/80 hover:bg-slate-800 px-4 py-2.5 text-sm font-medium text-slate-100 transition mb-4"
            >
              <svg className="h-4 w-4" viewBox="0 0 24 24">
                <path
                  fill="#EA4335"
                  d="M12 5c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 1.09 14.97 0 12 0 7.31 0 3.25 2.69 1.27 6.61l3.67 2.84C5.8 6.86 8.64 5 12 5z"
                />
                <path
                  fill="#4285F4"
                  d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58l3.71 2.88c2.17-2 3.71-4.95 3.71-8.7z"
                />
                <path
                  fill="#FBBC05"
                  d="M4.94 14.55c-.22-.66-.35-1.36-.35-2.05s.13-1.39.35-2.05L1.27 7.61C.46 9.23 0 11.06 0 12.5s.46 3.27 1.27 4.89l3.67-2.84z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.71-2.88c-1.08.72-2.45 1.16-4.22 1.16-3.36 0-6.2-1.86-7.06-4.45L1.27 17.76C3.25 21.69 7.31 24 12 24z"
                />
              </svg>
              Continue with Google (Gmail)
            </button>
            <div className="relative flex items-center justify-center mb-4">
              <div className="border-t border-slate-800 w-full" />
              <span className="bg-[#0d1323] px-3 text-[11px] uppercase tracking-wider text-slate-500">
                or
              </span>
              <div className="border-t border-slate-800 w-full" />
            </div>
          </>
        )}

        {error && (
          <div className="mb-4 rounded-xl border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-300">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3.5">
          {(mode === "register" || mode === "quick-register") && (
            <div className="relative">
              <UserIcon className="absolute left-3.5 top-3 h-4 w-4 text-slate-500" />
              <input
                type="text"
                required
                placeholder="Full Name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-xl border border-slate-700/80 bg-slate-900/70 pl-10 pr-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none"
              />
            </div>
          )}

          {isQuick ? (
            <div className="relative">
              <UserIcon className="absolute left-3.5 top-3 h-4 w-4 text-slate-500" />
              <input
                type="text"
                required={mode === "quick-login"}
                placeholder={
                  mode === "quick-login" ? "Your username (e.g. bharat_dev)" : "Username (optional)"
                }
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="w-full rounded-xl border border-slate-700/80 bg-slate-900/70 pl-10 pr-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none"
              />
            </div>
          ) : (
            <>
              <div className="relative">
                <Mail className="absolute left-3.5 top-3 h-4 w-4 text-slate-500" />
                <input
                  type="email"
                  required
                  placeholder="Email (Gmail)"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-xl border border-slate-700/80 bg-slate-900/70 pl-10 pr-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none"
                />
              </div>
              <div className="relative">
                <Lock className="absolute left-3.5 top-3 h-4 w-4 text-slate-500" />
                <input
                  type="password"
                  required
                  minLength={6}
                  placeholder="Password (min 6 characters)"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full rounded-xl border border-slate-700/80 bg-slate-900/70 pl-10 pr-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none"
                />
              </div>
            </>
          )}

          {(mode === "register" || mode === "quick-register") && (
            <div className="relative">
              <Briefcase className="absolute left-3.5 top-3 h-4 w-4 text-slate-500" />
              <input
                type="text"
                placeholder="Profession (e.g. Student, Java Learner)"
                value={profession}
                onChange={(e) => setProfession(e.target.value)}
                className="w-full rounded-xl border border-slate-700/80 bg-slate-900/70 pl-10 pr-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none"
              />
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 py-2.5 text-sm font-semibold text-white shadow-lg shadow-blue-600/20 transition"
          >
            {loading
              ? "Please wait..."
              : mode === "register"
              ? "Register"
              : mode === "login"
              ? "Login"
              : mode === "quick-register"
              ? "Create Quick Account"
              : "Continue with Username"}
          </button>
        </form>

        {/* Toggle Login/Register */}
        <div className="mt-4 text-center text-xs text-slate-400">
          {!isQuick ? (
            mode === "register" ? (
              <>
                Already have an account?{" "}
                <button
                  type="button"
                  onClick={() => {
                    setMode("login");
                    setError(null);
                  }}
                  className="text-blue-400 hover:text-blue-300 font-medium"
                >
                  Login
                </button>
              </>
            ) : (
              <>
                Need an account?{" "}
                <button
                  type="button"
                  onClick={() => {
                    setMode("register");
                    setError(null);
                  }}
                  className="text-blue-400 hover:text-blue-300 font-medium"
                >
                  Register
                </button>
              </>
            )
          ) : mode === "quick-register" ? (
            <>
              Already created a username?{" "}
              <button
                type="button"
                onClick={() => {
                  setMode("quick-login");
                  setError(null);
                }}
                className="text-blue-400 hover:text-blue-300 font-medium"
              >
                Sign in with username
              </button>
            </>
          ) : (
            <>
              New here?{" "}
              <button
                type="button"
                onClick={() => {
                  setMode("quick-register");
                  setError(null);
                }}
                className="text-blue-400 hover:text-blue-300 font-medium"
              >
                Create quick account
              </button>
            </>
          )}
        </div>

        {/* Use Now (Guest) */}
        <div className="mt-5 pt-4 border-t border-slate-800 flex items-center justify-between">
          <span className="text-xs text-slate-500">Just want to practice right away?</span>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1 rounded-lg bg-slate-800 hover:bg-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 transition"
          >
            Use Now (Guest)
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
