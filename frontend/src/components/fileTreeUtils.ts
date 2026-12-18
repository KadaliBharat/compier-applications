import JSZip from "jszip";
import { FileNode } from "../types";

export interface BulkUploadItem {
  path: string;
  is_folder: boolean;
  content: string;
}

export interface TreeItem {
  node: FileNode;
  children: TreeItem[];
}

function compareTreeItems(a: TreeItem, b: TreeItem): number {
  if (a.node.is_folder !== b.node.is_folder) return a.node.is_folder ? -1 : 1;
  return a.node.name.localeCompare(b.node.name);
}

export function buildTree(nodes: FileNode[]): TreeItem[] {
  const byPath = new Map<string, TreeItem>();
  const sorted = [...nodes].sort((a, b) => {
    if (a.is_folder !== b.is_folder) return a.is_folder ? -1 : 1;
    return a.path.localeCompare(b.path);
  });

  for (const node of sorted) byPath.set(node.path, { node, children: [] });

  const roots: TreeItem[] = [];
  for (const item of byPath.values()) {
    const idx = item.node.path.lastIndexOf("/");
    const parent = idx === -1 ? undefined : byPath.get(item.node.path.slice(0, idx));
    if (parent) parent.children.push(item);
    else roots.push(item);
  }

  const sortRec = (list: TreeItem[]) => {
    list.splice(0, list.length, ...[...list].sort(compareTreeItems));
    list.forEach((item) => sortRec(item.children));
  };
  sortRec(roots);
  return roots;
}

export function shouldIgnorePath(relPath: string): boolean {
  const lower = relPath.toLowerCase();
  return (
    lower.endsWith(".class") ||
    lower.endsWith(".pyc") ||
    lower.endsWith(".jar") ||
    lower.endsWith(".exe") ||
    lower.endsWith(".ds_store") ||
    lower.includes("/.git/") ||
    lower.startsWith(".git/") ||
    lower.includes("/__pycache__/") ||
    lower.includes("/node_modules/")
  );
}

export async function readEntryRecursive(
  entry: FileSystemEntry,
  prefix = ""
): Promise<BulkUploadItem[]> {
  const cleanName = entry.name.replace(/^\/+|\/+$/g, "");
  const relPath = prefix ? `${prefix}/${cleanName}` : cleanName;
  if (shouldIgnorePath(relPath)) return [];

  if (entry.isFile) {
    const fileMethod = Reflect.get(entry, "file");
    if (typeof fileMethod !== "function") return [];
    const file = await new Promise<File>((resolve, reject) => {
      Reflect.apply(fileMethod, entry, [resolve, reject]);
    });
    if (file.name.toLowerCase().endsWith(".zip")) {
      const zip = await JSZip.loadAsync(file);
      const items: BulkUploadItem[] = [];
      for (const [zPath, zEntry] of Object.entries(zip.files)) {
        const clean = zPath.replace(/^\/+|\/+$/g, "");
        if (!clean || shouldIgnorePath(clean)) continue;
        items.push({
          path: clean,
          is_folder: zEntry.dir,
          content: zEntry.dir ? "" : await zEntry.async("string"),
        });
      }
      return items;
    }
    return [{ path: relPath, is_folder: false, content: await file.text() }];
  }

  if (entry.isDirectory) {
    const createReader = Reflect.get(entry, "createReader");
    if (typeof createReader !== "function") return [];
    const reader: FileSystemDirectoryReader = Reflect.apply(createReader, entry, []);
    const allEntries: FileSystemEntry[] = [];
    while (true) {
      const batch = await new Promise<FileSystemEntry[]>((resolve, reject) =>
        reader.readEntries(resolve, reject)
      );
      if (batch.length === 0) break;
      allEntries.push(...batch);
    }
    const results: BulkUploadItem[] = [{ path: relPath, is_folder: true, content: "" }];
    for (const child of allEntries) results.push(...(await readEntryRecursive(child, relPath)));
    return results;
  }
  return [];
}
