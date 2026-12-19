import { useCallback } from "react";
import type { Dispatch, MouseEvent, MutableRefObject, SetStateAction } from "react";
import JSZip from "jszip";
import { api } from "./api";
import type { BulkUploadItem } from "./components/FileTree";
import { newFileStarter } from "./starterTemplates";
import type { FileNode, Project, User } from "./types";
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
  showToast: (message: string) => void;
}

export function useWorkspaceFiles(options: WorkspaceFileOptions) {
  const {
    activeProject, activeFileNode, activeFilePath, openTabs, projects, user,
    pendingSavesRef, fileTimersRef, notesTimerRef, setProjects, setDirtyPaths,
    setSaveState, setLastSavedAt, setActiveFilePath, setOpenTabs, setMobilePane, showToast,
  } = options;

  const flushPendingSaves = useCallback(async () => {
    for (const timerId of fileTimersRef.current.values()) window.clearTimeout(timerId);
    fileTimersRef.current.clear();
    const entries = Array.from(pendingSavesRef.current.entries());
    if (entries.length === 0 || !user) return;
    setSaveState("saving");
    let anyFailed = false;
    for (const [key, item] of entries) {
      try {
        await api.updateNode(item.projectId, item.nodeId, { content: item.content });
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
    if (!user) {
      pendingSavesRef.current.delete(key);
      setDirtyPaths((paths) => ({ ...paths, [entry.path]: false }));
      setSaveState("saved");
      return;
    }
    setSaveState("saving");
    try {
      await api.updateNode(entry.projectId, entry.nodeId, { content: entry.content });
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
    setOpenTabs((tabs) => tabs.includes(path) ? tabs : [...tabs, path]);
    setMobilePane("editor");
  }, [setActiveFilePath, setMobilePane, setOpenTabs]);

  const handleCloseTab = useCallback((path: string, event: MouseEvent) => {
    event.stopPropagation();
    const remaining = openTabs.filter((tab) => tab !== path);
    setOpenTabs(remaining);
    if (activeFilePath === path) setActiveFilePath(remaining[remaining.length - 1] || null);
  }, [activeFilePath, openTabs, setActiveFilePath, setOpenTabs]);

  const handleCreateNode = useCallback(async (path: string, isFolder: boolean, customContent?: string) => {
    if (!activeProject) return;
    const content = isFolder
      ? ""
      : customContent !== undefined
      ? customContent
      : newFileStarter(path, activeProject.language);
    if (user) {
      try {
        const updatedNodes = await api.createNode(activeProject.id, { path, is_folder: isFolder, content });
        setProjects((previous) => previous.map((project) => project.id === activeProject.id ? { ...project, nodes: updatedNodes } : project));
        setLastSavedAt(new Date());
      } catch (error) {
        showToast(error instanceof Error ? error.message : "Could not create item");
      }
      return;
    }
    if ((activeProject.nodes || []).some((node) => node.path === path)) {
      showToast(`'${path}' already exists`);
      return;
    }
    const parts = path.split("/");
    const newNodes: FileNode[] = [...(activeProject.nodes || [])];
    for (let index = 1; index < parts.length; index++) {
      const folderPath = parts.slice(0, index).join("/");
      if (!newNodes.some((node) => node.path === folderPath)) {
        newNodes.push({ id: `g-${Date.now()}-${index}`, path: folderPath, name: parts[index - 1]!, is_folder: true, content: "" });
      }
    }
    newNodes.push({
      id: `g-${Date.now()}`,
      path,
      name: parts[parts.length - 1]!,
      is_folder: isFolder,
      is_binary: !isFolder && isDocxPath(path),
      mime_type: !isFolder && isDocxPath(path) ? DOCX_MIME : null,
      content,
    });
    setProjects((previous) => previous.map((project) => project.id === activeProject.id ? { ...project, nodes: newNodes } : project));
  }, [activeProject, setLastSavedAt, setProjects, showToast, user]);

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

  const handleRenameNode = useCallback(async (node: FileNode, newPath: string) => {
    if (!activeProject) return;
    await flushPendingSaves();
    if (user) {
      try {
        const updatedNodes = await api.updateNode(activeProject.id, node.id, { new_path: newPath });
        setProjects((previous) => previous.map((project) => project.id === activeProject.id ? {
          ...project, entry_file: project.entry_file === node.path ? newPath : project.entry_file, nodes: updatedNodes,
        } : project));
      } catch (error) {
        showToast(error instanceof Error ? error.message : "Rename failed");
        return;
      }
    } else {
      const oldPath = node.path;
      const updatedNodes = (activeProject.nodes || []).map((item) => {
        if (item.path === oldPath) return { ...item, path: newPath, name: newPath.split("/").pop() || newPath };
        if (node.is_folder && item.path.startsWith(`${oldPath}/`)) return { ...item, path: newPath + item.path.slice(oldPath.length) };
        return item;
      });
      const updatedEntry = activeProject.entry_file === oldPath ? newPath
        : node.is_folder && activeProject.entry_file.startsWith(`${oldPath}/`)
          ? newPath + activeProject.entry_file.slice(oldPath.length) : activeProject.entry_file;
      setProjects((previous) => previous.map((project) => project.id === activeProject.id
        ? { ...project, entry_file: updatedEntry, nodes: updatedNodes } : project));
    }
    setOpenTabs((tabs) => tabs.map((tab) => tab === node.path ? newPath
      : node.is_folder && tab.startsWith(`${node.path}/`) ? newPath + tab.slice(node.path.length) : tab));
    if (activeFilePath === node.path) setActiveFilePath(newPath);
  }, [activeFilePath, activeProject, flushPendingSaves, setActiveFilePath, setOpenTabs, setProjects, showToast, user]);

  const handleDeleteNode = useCallback(async (node: FileNode) => {
    if (!activeProject) return;
    if (!node.id || node.id === activeProject.id) {
      const msg = "Invalid file identifier; refusing to delete.";
      showToast(msg);
      throw new Error(msg);
    }

    const isMatch = (p: string) => p === node.path || (node.is_folder && p.startsWith(`${node.path}/`));
    let updatedNodes: FileNode[];

    if (user) {
      try {
        const result = await api.deleteNode(activeProject.id, node.id);
        if (!Array.isArray(result)) {
          throw new Error("Unexpected response from server while deleting item.");
        }
        updatedNodes = result;
      } catch (error) {
        const msg = error instanceof Error ? error.message : "Delete failed";
        showToast(msg);
        throw error instanceof Error ? error : new Error(msg);
      }
    } else {
      updatedNodes = (activeProject.nodes || []).filter((item) => !isMatch(item.path));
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
      if (user && !node.id.startsWith("g-")) {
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
    handleCreateNode, handleBulkUpload, handleRenameNode, handleDeleteNode, handleSetEntryFile,
    handleNotesChange, handleDownloadNode, handleDownloadZip,
  };
}
