import React, { useState } from "react";
import { ArrowRightCircle, Download, FileText, Loader2 } from "lucide-react";
import { FileNode } from "../types";

interface LegacyDocxCardProps {
  fileNode: FileNode;
  isAuthenticated: boolean;
  onDownload: (node: FileNode) => Promise<void> | void;
  onConvertToNote?: (node: FileNode) => Promise<void>;
}

export const LegacyDocxCard: React.FC<LegacyDocxCardProps> = ({
  fileNode,
  isAuthenticated,
  onDownload,
  onConvertToNote,
}) => {
  const [converting, setConverting] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleConvert = async () => {
    if (!onConvertToNote || converting) return;
    setError(null);
    setConverting(true);
    try {
      await onConvertToNote(fileNode);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not convert this .docx file.");
    } finally {
      setConverting(false);
    }
  };

  const handleDownload = async () => {
    if (downloading) return;
    setError(null);
    setDownloading(true);
    try {
      await onDownload(fileNode);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not download this .docx file.");
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="flex h-full items-center justify-center bg-editor p-6">
      <div className="w-full max-w-lg rounded-2xl border border-border bg-card p-8 text-center shadow-2xl">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-blue-600/15 text-blue-500">
          <FileText className="h-6 w-6" />
        </div>
        <h2 className="text-lg font-semibold text-foreground">{fileNode.name}</h2>
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
          Your legacy Word document is preserved safely in storage and excluded from the compiler.
          Codz now uses <strong className="text-foreground">Rebodocs</strong> for full multipage Word
          document editing (toolbar, ruler, tables, headers/footers, and comments).
        </p>

        {error && (
          <div className="mt-4 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {error}
          </div>
        )}

        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          {isAuthenticated && onConvertToNote && (
            <button
              type="button"
              onClick={() => void handleConvert()}
              disabled={converting}
              className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50 transition"
            >
              {converting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ArrowRightCircle className="h-4 w-4" />
              )}
              <span>Convert to Codz Note</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleDownload()}
            disabled={downloading}
            className="inline-flex items-center gap-2 rounded-lg border border-border bg-background px-4 py-2 text-xs font-medium text-foreground hover:bg-muted disabled:opacity-50 transition"
          >
            {downloading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Download className="h-4 w-4" />
            )}
            <span>Download .docx</span>
          </button>
        </div>

        <p className="mt-4 text-[11px] text-muted-foreground">
          Converting creates a new editable Rebodocs Word document while keeping this original .docx file intact.
        </p>
      </div>
    </div>
  );
};
