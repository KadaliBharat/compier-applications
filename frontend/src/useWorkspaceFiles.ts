import { useCallback, useRef } from "react";
import type { Dispatch, MouseEvent, MutableRefObject, SetStateAction } from "react";
import JSZip from "jszip";
import { api } from "./api";
import type { BulkUploadItem } from "./components/FileTree";
import { newFileStarter } from "./starterTemplates";
import type { FileNode, Project, User } from "./types";
import {
  migrateExplorerPaths,
  migrateViewStatePaths,
} from "./utils/editorViewState";
import {
  DOCX_MIME,
  dataUriToUint8Array,
  isBinaryDocumentNode,
  isDocxPath,
} from "./utils/legacyDocx";
import { GUEST_STORAGE_KEY } from "./workspaceStorage";

export interface PendingSaveEntry {
  projectId: string;
  nodeId: string;
  path: string;
  content: string;
}

type SaveState = "saved" | "saving" | "unsaved" | "error";

interface WorkspaceFileOptions {
  activeProject: Project | undefined;
  activeFileNode: FileNode | null;
  activeFilePath: string | null;
  openTabs: string[];
  projects: Project[];
  user: User | null;
  pendingSavesRef: MutableRefObject<Map<string, PendingSaveEntry>>;
  fileTimersRef: MutableRefObject<Map<string, number>>;
  notesTimerRef: MutableRefObject<number | null>;
  setProjects: Dispatch<SetStateAction<Project[]>>;
  setDirtyPaths: Dispatch<SetStateAction<Record<string, boolean>>>;
  setSaveState: Dispatch<SetStateAction<SaveState>>;
  setLastSavedAt: Dispatch<SetStateAction<Date | null>>;
  setActiveFilePath: Dispatch<SetStateAction<string | null>>;
  setOpenTabs: Dispatch<SetStateAction<string[]>>;
  setMobilePane: Dispatch<SetStateAction<"files" | "editor" | "console">>;
  showToast: (message: string, action?: { label: string; onClick: () => void }) => void;
}

export function useWorkspaceFiles(options: WorkspaceFileOptions) {
  const {
    activeProject, activeFileNode, activeFilePath, openTabs, projects, user,
    pendingSavesRef, fileTimersRef, notesTimerRef, setProjects, setDirtyPaths,
    setSaveState, setLastSavedAt, setActiveFilePath, setOpenTabs, setMobilePane, showToast,
  } = options;

  // Prevent duplicate creates from rapid clicks / Enter+Blur races
  const creatingInFlightRef = useRef<Set<string>>(new Set());
  // Track edits typed on an optimistic temp node while its POST is still in flight
  const tempEditsRef = useRef<Map<string, string>>(new Map());

  const flushPendingSaves = useCallback(async () => {
    for (const timerId of fileTimersRef.current.values()) window.clearTimeout(timerId);
    fileTimersRef.current.clear();
    const entries = Array.from(pendingSavesRef.current.entries()).filter(
      ([, item]) => !item.nodeId.startsWith("temp-")
    );
    if (entries.length === 0 || !user) return;
    setSaveState("saving");
    let anyFailed = false;
    for (const [key, item] of entries) {
      try {
        await api.updateNode(item.projectId, item.nodeId, { content: item.content }, { changedOnly: true });
        pendingSavesRef.current.delete(key);
        setDirtyPaths((paths) => ({ ...paths, [item.path]: false }));
      } catch {
        anyFailed = true;
      }
    }
    if (anyFailed) {
      setSaveState("error");
      showToast("Some changes could not be saved. Click Retry Save.");
    } else {
      setSaveState("saved");
      setLastSavedAt(new Date());
    }
  }, [fileTimersRef, pendingSavesRef, setDirtyPaths, setLastSavedAt, setSaveState, showToast, user]);

  const persistSingleEntry = useCallback(async (key: string, entry: PendingSaveEntry) => {
    if (entry.nodeId.startsWith("temp-")) return;
    if (!user) {
      pendingSavesRef.current.delete(key);
      setDirtyPaths((paths) => ({ ...paths, [entry.path]: false }));
      setSaveState("saved");
      return;
    }
    setSaveState("saving");
    try {
      await api.updateNode(entry.projectId, entry.nodeId, { content: entry.content }, { changedOnly: true });
      const latest = pendingSavesRef.current.get(key);
      if (latest && latest.content === entry.content) {
        pendingSavesRef.current.delete(key);
        setDirtyPaths((paths) => ({ ...paths, [entry.path]: false }));
      }
      if (pendingSavesRef.current.size === 0) {
        setSaveState("saved");
        setLastSavedAt(new Date());
      }
    } catch (error) {
      setSaveState("error");
      showToast(error instanceof Error ? `Save failed: ${error.message}` : "Save failed. Click Retry.");
    }
  }, [pendingSavesRef, setDirtyPaths, setLastSavedAt, setSaveState, showToast, user]);

  const queueNodeContentSave = useCallback((projectId: string, nodeId: string, path: string, value: string) => {
    setProjects((previous) => previous.map((project) => project.id !== projectId ? project : {
      ...project,
      nodes: (project.nodes || []).map((node) => node.id === nodeId ? { ...node, content: value } : node),
    }));
    setDirtyPaths((paths) => ({ ...paths, [path]: true }));
    if (!user) {
      setSaveState("saved");
      setLastSavedAt(new Date());
      return;
    }
    if (nodeId.startsWith("temp-")) {
      tempEditsRef.current.set(`${projectId}::${path}`, value);
      setSaveState("saving");
      return;
    }
    setSaveState("unsaved");
    const key = `${projectId}::${nodeId}`;
    const entry = { projectId, nodeId, path, content: value };
    pendingSavesRef.current.set(key, entry);
    const existingTimer = fileTimersRef.current.get(key);
    if (existingTimer) window.clearTimeout(existingTimer);
    const timerId = window.setTimeout(() => {
      fileTimersRef.current.delete(key);
      const latest = pendingSavesRef.current.get(key);
      if (latest) void persistSingleEntry(key, latest);
    }, 700);
    fileTimersRef.current.set(key, timerId);
  }, [fileTimersRef, pendingSavesRef, persistSingleEntry, setDirtyPaths, setLastSavedAt, setProjects, setSaveState, user]);

  const handleEditorChange = useCallback((value: string | undefined) => {
    if (!activeProject || !activeFileNode || value === undefined) return;
    queueNodeContentSave(activeProject.id, activeFileNode.id, activeFileNode.path, value);
  }, [activeFileNode, activeProject, queueNodeContentSave]);

  const handleWordDocumentChange = useCallback((nodeId: string, value: string) => {
    if (!activeProject) return;
    const node = (activeProject.nodes || []).find((item) => item.id === nodeId);
    if (!node) return;
    queueNodeContentSave(activeProject.id, node.id, node.path, value);
  }, [activeProject, queueNodeContentSave]);

  const handleManualSave = useCallback(async () => {
    if (!activeProject || !activeFileNode) return;
    if (!user) {
      localStorage.setItem(GUEST_STORAGE_KEY, JSON.stringify(projects));
      setDirtyPaths((paths) => ({ ...paths, [activeFileNode.path]: false }));
      setSaveState("saved");
      setLastSavedAt(new Date());
      showToast(`Saved ${activeFileNode.name} locally`);
      return;
    }
    if (activeFileNode.id.startsWith("temp-")) {
      showToast("File is still being created...");
      return;
    }
    const key = `${activeProject.id}::${activeFileNode.id}`;
    pendingSavesRef.current.set(key, {
      projectId: activeProject.id,
      nodeId: activeFileNode.id,
      path: activeFileNode.path,
      content: activeFileNode.content,
    });
    await flushPendingSaves();
    showToast(`Saved ${activeFileNode.name}`);
  }, [activeFileNode, activeProject, flushPendingSaves, pendingSavesRef, projects, setDirtyPaths, setLastSavedAt, setSaveState, showToast, user]);

  const handleSelectFile = useCallback((path: string) => {
    setActiveFilePath(path);
    setOpenTabs((tabs) => (tabs.includes(path) ? tabs : [...tabs, path]));
    setMobilePane("editor");
  }, [setActiveFilePath, setMobilePane, setOpenTabs]);

  const handleCloseTab = useCallback((path: string, event: MouseEvent) => {
    event.stopPropagation();
    const remaining = openTabs.filter((tab) => tab !== path);
    setOpenTabs(remaining);
    if (activeFilePath === path) setActiveFilePath(remaining[remaining.length - 1] || null);
  }, [activeFilePath, openTabs, setActiveFilePath, setOpenTabs]);

  const handleCreateNode = useCallback(async (rawPath: string, isFolder: boolean, customContent?: string) => {
    if (!activeProject) return;
    const path = rawPath.replace(/\\/g, "/").trim().replace(/^\/+|\/+$/g, "");
    if (!path) return;
    const projectId = activeProject.id;
    const flightKey = `${projectId}::${path}`;
    if (creatingInFlightRef.current.has(flightKey)) {
      return;
    }
    if ((activeProject.nodes || []).some((node) => node.path === path)) {
      showToast(`'${path}' already exists`);
      if (!isFolder) handleSelectFile(path);
      return;
    }

    const content = isFolder
      ? ""
      : customContent !== undefined
      ? customContent
      : newFileStarter(path, activeProject.language);

    const parts = path.split("/");
    const tempNodesToAdd: FileNode[] = [];
    const existingPaths = new Set((activeProject.nodes || []).map((n) => n.path));
    const ts = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    for (let index = 1; index < parts.length; index++) {
      const folderPath = parts.slice(0, index).join("/");
      if (!existingPaths.has(folderPath)) {
        tempNodesToAdd.push({
          id: user ? `temp-f-${ts}-${index}` : `g-${ts}-${index}`,
          project_id: projectId,
          path: folderPath,
          name: parts[index - 1]!,
          is_folder: true,
          content: "",
        });
      }
    }
    const targetTempId = user ? `temp-${ts}` : `g-${ts}`;
    tempNodesToAdd.push({
      id: targetTempId,
      project_id: projectId,
      path,
      name: parts[parts.length - 1]!,
      is_folder: isFolder,
      is_binary: !isFolder && isDocxPath(path),
      mime_type: !isFolder && isDocxPath(path) ? DOCX_MIME : null,
      content,
    });

    // Optimistically insert & open immediately so editor feels instant
    setProjects((previous) =>
      previous.map((project) =>
        project.id === projectId
          ? { ...project, nodes: [...(project.nodes || []), ...tempNodesToAdd] }
          : project
      )
    );
    if (!isFolder) {
      handleSelectFile(path);
    }

    if (!user) {
      setSaveState("saved");
      setLastSavedAt(new Date());
      return;
    }

    creatingInFlightRef.current.add(flightKey);
    setSaveState("saving");
    if (!isFolder) {
      setDirtyPaths((prev) => ({ ...prev, [path]: true }));
    }

    try {
      const createdNodes = await api.createNode(
        projectId,
        { path, is_folder: isFolder, content },
        { changedOnly: true }
      );
      const tempIds = new Set(tempNodesToAdd.map((n) => n.id));
      const typedWhileCreating = tempEditsRef.current.get(flightKey);
      tempEditsRef.current.delete(flightKey);

      setProjects((previous) =>
        previous.map((project) => {
          if (project.id !== projectId) return project;
          const kept = (project.nodes || []).filter((n) => !tempIds.has(n.id));
          const merged = createdNodes.map((n) =>
            !n.is_folder && n.path === path && typedWhileCreating !== undefined
              ? { ...n, content: typedWhileCreating }
              : n
          );
          const mergedPaths = new Set(merged.map((n) => n.path));
          return {
            ...project,
            nodes: [...kept.filter((n) => !mergedPaths.has(n.path)), ...merged],
          };
        })
      );

      const realFileNode = createdNodes.find((n) => !n.is_folder && n.path === path);
      if (realFileNode && typedWhileCreating !== undefined) {
        // Persist edits typed while creation was in flight
        const saveKey = `${projectId}::${realFileNode.id}`;
        const entry: PendingSaveEntry = {
          projectId,
          nodeId: realFileNode.id,
          path,
          content: typedWhileCreating,
        };
        pendingSavesRef.current.set(saveKey, entry);
        void persistSingleEntry(saveKey, entry);
      } else {
        setDirtyPaths((prev) => ({ ...prev, [path]: false }));
        if (pendingSavesRef.current.size === 0) {
          setSaveState("saved");
          setLastSavedAt(new Date());
        }
      }
    } catch (error) {
      const tempIds = new Set(tempNodesToAdd.map((n) => n.id));
      tempEditsRef.current.delete(flightKey);
      setProjects((previous) =>
        previous.map((project) =>
          project.id === projectId
            ? { ...project, nodes: (project.nodes || []).filter((n) => !tempIds.has(n.id)) }
            : project
        )
      );
      setDirtyPaths((prev) => {
        const next = { ...prev };
        delete next[path];
        return next;
      });
      if (!isFolder) {
        setOpenTabs((tabs) => {
          const remaining = tabs.filter((t) => t !== path);
          setActiveFilePath((cur) => (cur === path ? remaining[remaining.length - 1] || null : cur));
          return remaining;
        });
      }
      setSaveState("error");
      showToast(error instanceof Error ? error.message : "Could not create item");
    } finally {
      creatingInFlightRef.current.delete(flightKey);
    }
  }, [activeProject, handleSelectFile, pendingSavesRef, persistSingleEntry, setActiveFilePath, setDirtyPaths, setLastSavedAt, setOpenTabs, setProjects, setSaveState, showToast, user]);

  const handleBulkUpload = useCallback(async (items: BulkUploadItem[]) => {
    if (!activeProject || items.length === 0) return;
    const uploadedFiles = items.filter((item) => !item.is_folder);
    const firstJava = uploadedFiles.find((file) => file.path.endsWith(".java"));
    const firstPython = uploadedFiles.find((file) => file.path.endsWith(".py"));
    const firstRunnable = firstJava || firstPython;
    let updatedLanguage = activeProject.language;
    let updatedEntry = activeProject.entry_file;
    if (firstJava && !firstPython && activeProject.language !== "java") {
      updatedLanguage = "java";
      updatedEntry = firstJava.path;
    } else if (firstPython && !firstJava && activeProject.language !== "python") {
      updatedLanguage = "python";
      updatedEntry = firstPython.path;
    } else if (firstRunnable && !(activeProject.nodes || []).some((node) => !node.is_folder)) {
      updatedEntry = firstRunnable.path;
    }
    if (user) {
      try {
        const updatedNodes = await api.bulkCreateNodes(activeProject.id, items, true);
        if (updatedLanguage !== activeProject.language || updatedEntry !== activeProject.entry_file) {
          await api.updateProject(activeProject.id, { language: updatedLanguage, entry_file: updatedEntry });
        }
        setProjects((previous) => previous.map((project) => project.id === activeProject.id
          ? { ...project, language: updatedLanguage, entry_file: updatedEntry, nodes: updatedNodes } : project));
        setLastSavedAt(new Date());
      } catch (error) {
        showToast(error instanceof Error ? error.message : "Folder upload failed");
        return;
      }
    } else {
      const byPath = new Map<string, FileNode>();
      for (const existing of activeProject.nodes || []) byPath.set(existing.path, existing);
      let sequence = 0;
      for (const item of items) {
        const normalized = item.path.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
        if (!normalized) continue;
        const parts = normalized.split("/");
        for (let index = 1; index < parts.length; index++) {
          const folderPath = parts.slice(0, index).join("/");
          if (!byPath.has(folderPath)) {
            byPath.set(folderPath, { id: `g-${Date.now()}-${sequence++}`, path: folderPath, name: parts[index - 1]!, is_folder: true, content: "" });
          }
        }
        const current = byPath.get(normalized);
        if (current && !current.is_folder && !item.is_folder) byPath.set(normalized, { ...current, content: item.content });
        else if (!current) byPath.set(normalized, {
          id: `g-${Date.now()}-${sequence++}`, path: normalized, name: parts[parts.length - 1]!,
          is_folder: item.is_folder,
          is_binary: !item.is_folder && isDocxPath(normalized),
          mime_type: !item.is_folder && isDocxPath(normalized) ? DOCX_MIME : null,
          content: item.is_folder ? "" : item.content,
        });
      }
      setProjects((previous) => previous.map((project) => project.id === activeProject.id
        ? { ...project, language: updatedLanguage, entry_file: updatedEntry, nodes: Array.from(byPath.values()) } : project));
    }
    const targetOpen = firstRunnable || uploadedFiles[0];
    if (targetOpen) handleSelectFile(targetOpen.path);
    showToast(`Uploaded ${uploadedFiles.length} file${uploadedFiles.length === 1 ? "" : "s"}!`);
  }, [activeProject, handleSelectFile, setLastSavedAt, setProjects, showToast, user]);

  const applyPathMigration = useCallback((
    projectId: string,
    node: FileNode,
    newPath: string,
    overwrite: boolean,
    serverChanged?: FileNode[]
  ) => {
    const oldPath = node.path;
    const isFolder = node.is_folder;
    const mapPath = (p: string) =>
      p === oldPath ? newPath : isFolder && p.startsWith(`${oldPath}/`) ? newPath + p.slice(oldPath.length) : p;

    setProjects((previous) =>
      previous.map((project) => {
        if (project.id !== projectId) return project;
        const currentNodes = project.nodes || [];
        let nextNodes: FileNode[];
        if (serverChanged && serverChanged.length > 0) {
          const prevById = new Map(currentNodes.map((n) => [n.id, n]));
          const changedIds = new Set(serverChanged.map((n) => n.id));
          const updatedFromServer: FileNode[] = serverChanged.map((sn) => {
            const prev = prevById.get(sn.id);
            return prev ? { ...prev, path: sn.path, name: sn.name, updated_at: sn.updated_at } : sn;
          });
          // Drop any overwritten target file at newPath with a different ID
          nextNodes = currentNodes.filter(
            (n) => !changedIds.has(n.id) && !(overwrite && !isFolder && n.path === newPath)
          );
          nextNodes.push(...updatedFromServer);
        } else {
          nextNodes = currentNodes
            .filter((n) => !(overwrite && !isFolder && n.id !== node.id && n.path === newPath))
            .map((item) => {
              if (item.path === oldPath) {
                return { ...item, path: newPath, name: newPath.split("/").pop() || newPath };
              }
              if (isFolder && item.path.startsWith(`${oldPath}/`)) {
                const nextP = newPath + item.path.slice(oldPath.length);
                return { ...item, path: nextP, name: nextP.split("/").pop() || nextP };
              }
              return item;
            });
        }
        const nextEntry = mapPath(project.entry_file);
        return { ...project, entry_file: nextEntry, nodes: nextNodes };
      })
    );

    // Update pending save path metadata without losing unsaved edits
    for (const [, entry] of pendingSavesRef.current.entries()) {
      if (entry.projectId === projectId) {
        const mapped = mapPath(entry.path);
        if (mapped !== entry.path) entry.path = mapped;
      }
    }

    setDirtyPaths((prev) => {
      const next: Record<string, boolean> = {};
      for (const [k, v] of Object.entries(prev)) {
        next[mapPath(k)] = v;
      }
      return next;
    });

    setOpenTabs((tabs) => {
      const mapped = tabs.map(mapPath);
      return Array.from(new Set(mapped));
    });
    if (activeFilePath) {
      const mappedActive = mapPath(activeFilePath);
      if (mappedActive !== activeFilePath) setActiveFilePath(mappedActive);
    }

    migrateExplorerPaths(user?.id, projectId, oldPath, newPath, isFolder);
    migrateViewStatePaths(user?.id, projectId, oldPath, newPath, isFolder);
  }, [activeFilePath, pendingSavesRef, setActiveFilePath, setDirtyPaths, setOpenTabs, setProjects, user?.id]);

  const handleRenameNode = useCallback(async (node: FileNode, newPath: string, overwrite = false) => {
    if (!activeProject) return;
    const cleaned = newPath.replace(/\\/g, "/").trim().replace(/^\/+|\/+$/g, "");
    if (!cleaned || cleaned === node.path) return;
    if (node.is_folder && cleaned.startsWith(`${node.path}/`)) {
      showToast("Cannot move a folder into itself or its subfolder");
      throw new Error("Cannot move a folder into itself or its subfolder");
    }
    await flushPendingSaves();
    if (user) {
      try {
        const changedNodes = await api.updateNode(
          activeProject.id,
          node.id,
          { new_path: cleaned, overwrite },
          { changedOnly: true }
        );
        applyPathMigration(activeProject.id, node, cleaned, overwrite, changedNodes);
        setLastSavedAt(new Date());
      } catch (error) {
        const msg = error instanceof Error ? error.message : "Move/rename failed";
        showToast(msg);
        throw error instanceof Error ? error : new Error(msg);
      }
    } else {
      const conflict = (activeProject.nodes || []).find((n) => n.path === cleaned && n.id !== node.id);
      if (conflict && (!overwrite || node.is_folder || conflict.is_folder)) {
        const msg = `'${cleaned}' already exists`;
        showToast(msg);
        throw new Error(msg);
      }
      if (node.is_folder) {
        const existingSet = new Set(
          (activeProject.nodes || [])
            .filter((n) => n.path !== node.path && !n.path.startsWith(`${node.path}/`))
            .map((n) => n.path)
        );
        const collision = (activeProject.nodes || [])
          .filter((n) => n.path.startsWith(`${node.path}/`))
          .some((d) => existingSet.has(cleaned + d.path.slice(node.path.length)));
        if (collision) {
          const msg = "Destination folder has conflicting paths";
          showToast(msg);
          throw new Error(msg);
        }
      }
      applyPathMigration(activeProject.id, node, cleaned, overwrite);
    }
  }, [activeProject, applyPathMigration, flushPendingSaves, setLastSavedAt, showToast, user]);

  const handleMoveNode = useCallback(async (node: FileNode, destFolderPath: string, overwrite = false) => {
    const cleanDest = destFolderPath.replace(/\\/g, "/").trim().replace(/^\/+|\/+$/g, "");
    const targetPath = cleanDest ? `${cleanDest}/${node.name}` : node.name;
    if (targetPath === node.path) return;
    const prevIdx = node.path.lastIndexOf("/");
    const prevFolder = prevIdx === -1 ? "" : node.path.slice(0, prevIdx);
    const prevLabel = prevFolder ? prevFolder.split("/").join(" / ") : "Project Root";
    const destLabel = cleanDest ? cleanDest.split("/").join(" / ") : "Project Root";
    await handleRenameNode(node, targetPath, overwrite);
    const movedNode: FileNode = { ...node, path: targetPath };
    if (overwrite) {
      showToast(`Moved "${node.name}" to ${destLabel}`);
    } else {
      showToast(`Moved "${node.name}" to ${destLabel}`, {
        label: "Undo",
        onClick: () => {
          void handleRenameNode(movedNode, node.path, false)
            .then(() => showToast(`Restored "${node.name}" to ${prevLabel}`))
            .catch(() => {
              // Error already surfaced via showToast inside handleRenameNode
            });
        },
      });
    }
  }, [handleRenameNode, showToast]);

  const handleDeleteNode = useCallback(async (node: FileNode) => {
    if (!activeProject) return;
    if (!node.id || node.id === activeProject.id) {
      const msg = "Invalid file identifier; refusing to delete.";
      showToast(msg);
      throw new Error(msg);
    }

    const isMatch = (p: string) => p === node.path || (node.is_folder && p.startsWith(`${node.path}/`));

    if (user && !node.id.startsWith("temp-")) {
      try {
        await api.deleteNode(activeProject.id, node.id, { changedOnly: true });
      } catch (error) {
        const msg = error instanceof Error ? error.message : "Delete failed";
        showToast(msg);
        throw error instanceof Error ? error : new Error(msg);
      }
    }

    // Cancel pending autosave timers only for the deleted file (or deleted folder subtree)
    for (const [saveKey, pending] of Array.from(pendingSavesRef.current.entries())) {
      if (pending.projectId === activeProject.id && isMatch(pending.path)) {
        const timer = fileTimersRef.current.get(saveKey);
        if (timer) window.clearTimeout(timer);
        fileTimersRef.current.delete(saveKey);
        pendingSavesRef.current.delete(saveKey);
      }
    }

    const updatedNodes = (activeProject.nodes || []).filter((item) => !isMatch(item.path));
    const remainingFiles = updatedNodes.filter((item) => !item.is_folder);
    const nextEntryFile = isMatch(activeProject.entry_file)
      ? remainingFiles.find((f) => f.path.toLowerCase().endsWith(".java") || f.path.toLowerCase().endsWith(".py"))?.path || ""
      : activeProject.entry_file;

    setProjects((previous) =>
      previous.map((project) =>
        project.id === activeProject.id
          ? { ...project, entry_file: nextEntryFile, nodes: updatedNodes }
          : project
      )
    );
    setDirtyPaths((prev) => {
      const next = { ...prev };
      for (const p of Object.keys(next)) {
        if (isMatch(p)) delete next[p];
      }
      return next;
    });
    const remainingTabs = openTabs.filter((tab) => !isMatch(tab));
    setOpenTabs(remainingTabs);
    if (activeFilePath && isMatch(activeFilePath)) {
      const fallback = remainingTabs[remainingTabs.length - 1] || remainingFiles[0]?.path || null;
      setActiveFilePath(fallback);
    }
    showToast(`Deleted ${node.is_folder ? "folder" : "file"} "${node.name}" from ${activeProject.name}`);
  }, [activeFilePath, activeProject, fileTimersRef, openTabs, pendingSavesRef, setActiveFilePath, setDirtyPaths, setOpenTabs, setProjects, showToast, user]);

  const handleSetEntryFile = useCallback(async (path: string) => {
    if (!activeProject) return;
    setProjects((previous) => previous.map((project) => project.id === activeProject.id ? { ...project, entry_file: path } : project));
    if (user) await api.updateProject(activeProject.id, { entry_file: path }).catch(() => {});
    showToast(`Set '${path}' as main entry file`);
  }, [activeProject, setProjects, showToast, user]);

  const handleNotesChange = useCallback((notes: string) => {
    if (!activeProject) return;
    const projectId = activeProject.id;
    setProjects((previous) => previous.map((project) => project.id === projectId ? { ...project, notes } : project));
    if (user) {
      if (notesTimerRef.current) window.clearTimeout(notesTimerRef.current);
      notesTimerRef.current = window.setTimeout(() => { void api.updateProject(projectId, { notes }).catch(() => {}); }, 700);
    }
  }, [activeProject, notesTimerRef, setProjects, user]);

  const handleDownloadNode = useCallback(async (node: FileNode) => {
    if (!activeProject || node.is_folder) return;
    try {
      let blob: Blob;
      if (user && !node.id.startsWith("g-") && !node.id.startsWith("temp-")) {
        await flushPendingSaves();
        blob = await api.downloadNodeBlob(activeProject.id, node.id);
      } else if (isBinaryDocumentNode(node)) {
        const bytes = dataUriToUint8Array(node.content || "");
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        blob = new Blob([copy.buffer], { type: DOCX_MIME });
      } else {
        blob = new Blob([node.content || ""], { type: "text/plain;charset=utf-8" });
      }
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = node.name;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Could not download file");
    }
  }, [activeProject, flushPendingSaves, showToast, user]);

  const handleDownloadZip = useCallback(async () => {
    if (!activeProject) return;
    const zip = new JSZip();
    for (const node of activeProject.nodes || []) {
      if (node.is_folder) continue;
      if (isBinaryDocumentNode(node) && node.content) {
        zip.file(node.path, dataUriToUint8Array(node.content));
      } else {
        zip.file(node.path, node.content || "");
      }
    }
    const blob = await zip.generateAsync({ type: "blob" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${activeProject.name.replace(/\s+/g, "_")}.zip`;
    anchor.click();
    URL.revokeObjectURL(url);
  }, [activeProject]);

  return {
    flushPendingSaves, handleEditorChange, handleWordDocumentChange, handleManualSave, handleSelectFile, handleCloseTab,
    handleCreateNode, handleBulkUpload, handleRenameNode, handleMoveNode, handleDeleteNode, handleSetEntryFile,
    handleNotesChange, handleDownloadNode, handleDownloadZip,
  };
}
