import type { Dispatch, FormEvent, SetStateAction } from "react";
import { AuthModal, type AuthMode } from "./AuthModal";
import { Button, ModalShell } from "./ui/Primitives";
import type { AuthProviders, Language, User } from "../types";

export interface ToastAction {
  label: string;
  onClick: () => void;
}

interface WorkspaceDialogsProps {
  authModalOpen: boolean; authInitialMode: AuthMode; authResetToken: string; providers: AuthProviders;
  newProjModal: boolean; newProjName: string; newProjLang: Language; toast: string | null;
  toastAction?: ToastAction | null;
  onDismissToast?: () => void;
  setAuthModalOpen: Dispatch<SetStateAction<boolean>>; setNewProjModal: Dispatch<SetStateAction<boolean>>;
  setNewProjName: Dispatch<SetStateAction<string>>; setNewProjLang: Dispatch<SetStateAction<Language>>;
  handleAuthSuccess: (user: User) => Promise<void>; handleCreateProject: (event: FormEvent) => Promise<void>;
}
const languages: Language[] = ["python", "java"];

export function WorkspaceDialogs(props: WorkspaceDialogsProps) {
  const { authModalOpen, authInitialMode, authResetToken, providers, newProjModal, newProjName,
    newProjLang, toast, toastAction, onDismissToast, setAuthModalOpen, setNewProjModal, setNewProjName, setNewProjLang,
    handleAuthSuccess, handleCreateProject } = props;
  return (
    <>
      {/* Auth Experience */}
      <AuthModal
        isOpen={authModalOpen}
        initialMode={authInitialMode}
        initialResetToken={authResetToken}
        providers={providers}
        onClose={() => setAuthModalOpen(false)}
        onAuthSuccess={(authedUser) => { void handleAuthSuccess(authedUser); }}
      />

      {/* New Project Modal */}
      <ModalShell isOpen={newProjModal} onClose={() => setNewProjModal(false)} title="Create New Workspace">
        <form onSubmit={(event) => { void handleCreateProject(event); }} className="space-y-4">
          <div>
            <label htmlFor="new-workspace-name" className="block text-xs text-muted-foreground mb-1.5">Workspace Name</label>
            <input
              autoFocus
              id="new-workspace-name"
              type="text"
              placeholder="e.g. DSA Practice"
              value={newProjName}
              onChange={(e) => setNewProjName(e.target.value)}
              className="w-full rounded-xl border border-border/10 bg-card/[0.03] px-3.5 py-2.5 text-sm text-foreground focus:border-primary focus:outline-none"
            />
          </div>
          <div>
            <span className="block text-xs text-muted-foreground mb-1.5">Language</span>
            <div className="grid grid-cols-2 gap-2">
              {languages.map((lang) => (
                <button
                  key={lang}
                  type="button"
                  onClick={() => setNewProjLang(lang)}
                  className={`rounded-xl border py-2.5 text-xs font-semibold transition ${
                    newProjLang === lang
                      ? "border-primary bg-primary/20 text-primary"
                      : "border-border/10 text-muted-foreground hover:text-primary-foreground"
                  }`}
                >
                  {lang === "python" ? "Python 3" : "Java 21"}
                </button>
              ))}
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="ghost" onClick={() => setNewProjModal(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary">
              Create Workspace
            </Button>
          </div>
        </form>
      </ModalShell>

      {/* Toast Notification (supports Undo action for file/folder moves) */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 flex items-center gap-3 rounded-xl bg-popover/95 border border-primary/35 px-4 py-2 text-xs text-foreground shadow-2xl backdrop-blur-md animate-slide-up"
        >
          <span>{toast}</span>
          {toastAction && (
            <button
              type="button"
              onClick={() => {
                const fn = toastAction.onClick;
                onDismissToast?.();
                fn();
              }}
              className="rounded-lg bg-primary/20 border border-primary/40 px-2.5 py-0.5 text-[11px] font-semibold text-primary hover:bg-primary/30 transition"
            >
              {toastAction.label}
            </button>
          )}
        </div>
      )}
    </>
  );
}
