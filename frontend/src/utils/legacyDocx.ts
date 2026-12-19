export const DOCX_MIME =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export function isDocxPath(path: string | null | undefined): boolean {
  return Boolean(path && path.trim().toLowerCase().endsWith(".docx"));
}

export function isBinaryDocumentNode(node: { path: string; is_binary?: boolean }): boolean {
  return Boolean(node.is_binary) || isDocxPath(node.path);
}

export function dataUriToUint8Array(payload: string): Uint8Array {
  const cleaned = (payload || "").trim();
  if (!cleaned) return new Uint8Array(0);
  const commaIdx = cleaned.indexOf(",");
  const b64 = commaIdx !== -1 && cleaned.startsWith("data:") ? cleaned.slice(commaIdx + 1) : cleaned;
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function uint8ArrayToDocxDataUri(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return `data:${DOCX_MIME};base64,${btoa(binary)}`;
}
