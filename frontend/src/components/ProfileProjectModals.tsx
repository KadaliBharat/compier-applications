import React from "react";
import { Button, ModalShell } from "./ui/Primitives";
import type { Language, ProjectSummary } from "../types";

interface ProfileProjectModalsProps {
  newProjOpen: boolean;
  setNewProjOpen: React.Dispatch<React.SetStateAction<boolean>>;
  newProjName: string;
  setNewProjName: React.Dispatch<React.SetStateAction<string>>;
  newProjLang: Language;
  setNewProjLang: React.Dispatch<React.SetStateAction<Language>>;
  onCreateProject: (name: string, language: Language) => Promise<void>;
  renamingProj: ProjectSummary | null;
  setRenamingProj: React.Dispatch<React.SetStateAction<ProjectSummary | null>>;
  renameVal: string;
  setRenameVal: React.Dispatch<React.SetStateAction<string>>;
  onRenameProject: (projectId: string, newName: string) => Promise<void>;
  deletingProj: ProjectSummary | null;
  setDeletingProj: React.Dispatch<React.SetStateAction<ProjectSummary | null>>;
  onDeleteProject: (projectId: string) => Promise<void>;
  loadDashboard: (options: { silent: boolean }) => Promise<void>;
}

function pluralize(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

export const ProfileProjectModals: React.FC<ProfileProjectModalsProps> = ({
  newProjOpen, setNewProjOpen, newProjName, setNewProjName, newProjLang, setNewProjLang,
  onCreateProject, renamingProj, setRenamingProj, renameVal, setRenameVal, onRenameProject,
  deletingProj, setDeletingProj, onDeleteProject, loadDashboard,
}) => {

  return (
    <>
      {/* Create Project Modal */}
      <ModalShell isOpen={newProjOpen} onClose={() => setNewProjOpen(false)} title="Create New Project">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const nm = newProjName.trim() || `${newProjLang === "java" ? "Java" : "Python"} Project`;
            setNewProjOpen(false);
            setNewProjName("");
            await onCreateProject(nm, newProjLang);
            await loadDashboard({ silent: true });
          }}
          className="space-y-4"
        >
          <input
            autoFocus
            type="text"
            placeholder="Project name (e.g. Java Practice)"
            value={newProjName}
            onChange={(e) => setNewProjName(e.target.value)}
            className="w-full rounded-xl border border-border/10 bg-card/[0.03] px-3.5 py-2.5 text-sm text-foreground focus:border-primary focus:outline-none"
          />
          <div className="grid grid-cols-2 gap-2">
            {(["python", "java"] as Language[]).map((l) => (
              <button
                key={l}
                type="button"
                onClick={() => setNewProjLang(l)}
                className={`rounded-xl border py-2.5 text-xs font-semibold transition ${
                  newProjLang === l
                    ? "border-primary bg-primary/20 text-primary"
                    : "border-border/10 text-muted-foreground hover:text-foreground"
                }`}
              >
                {l === "python" ? "Python 3" : "Java 21"}
              </button>
            ))}
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setNewProjOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary">
              Create Project
            </Button>
          </div>
        </form>
      </ModalShell>

      {/* Rename Project Modal */}
      <ModalShell isOpen={Boolean(renamingProj)} onClose={() => setRenamingProj(null)} title="Rename Project">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!renamingProj) return;
            const target = renamingProj;
            setRenamingProj(null);
            if (renameVal.trim() && renameVal.trim() !== target.name) {
              await onRenameProject(target.id, renameVal.trim());
              await loadDashboard({ silent: true });
            }
          }}
          className="space-y-4"
        >
          <input
            autoFocus
            type="text"
            required
            value={renameVal}
            onChange={(e) => setRenameVal(e.target.value)}
            className="w-full rounded-xl border border-border/10 bg-card/[0.03] px-3.5 py-2.5 text-sm text-foreground focus:border-primary focus:outline-none"
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setRenamingProj(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary">
              Save Name
            </Button>
          </div>
        </form>
      </ModalShell>

      {/* Delete Project Confirmation */}
      <ModalShell
        isOpen={Boolean(deletingProj)}
        onClose={() => setDeletingProj(null)}
        title={`Delete "${deletingProj?.name || ""}"?`}
      >
        <div className="space-y-4">
          <p className="text-xs text-muted-foreground leading-relaxed">
            This will permanently delete {pluralize(deletingProj?.file_count ?? 0, "file")} and{" "}
            {pluralize(deletingProj?.folder_count ?? 0, "folder")} from your account.
          </p>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setDeletingProj(null)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="danger"
              onClick={async () => {
                if (!deletingProj) return;
                const target = deletingProj;
                setDeletingProj(null);
                await onDeleteProject(target.id);
                await loadDashboard({ silent: true });
              }}
            >
              Delete Project
            </Button>
          </div>
        </div>
      </ModalShell>

    </>
  );
};
