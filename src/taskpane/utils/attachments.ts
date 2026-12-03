import type { AttachmentKind, VizoraAttachment } from "../types/attachment";

export const maxAttachmentCount = 5;
export const maxAttachmentSizeBytes = 10 * 1024 * 1024;

const supportedExtensions = new Set(["png", "jpg", "jpeg", "webp", "pdf", "csv", "xlsx", "xls", "txt", "json"]);

export function getFileExtension(fileName: string): string {
  return fileName.split(".").pop()?.toLowerCase() ?? "";
}

export function getAttachmentKind(file: File): AttachmentKind {
  const extension = getFileExtension(file.name);

  if (file.type.startsWith("image/") || ["png", "jpg", "jpeg", "webp"].includes(extension)) {
    return "image";
  }

  if (file.type === "application/pdf" || extension === "pdf") {
    return "pdf";
  }

  if (["csv", "xlsx", "xls"].includes(extension)) {
    return "spreadsheet";
  }

  if (["txt", "json"].includes(extension)) {
    return "text";
  }

  return "other";
}

export function isSupportedAttachment(file: File): boolean {
  return supportedExtensions.has(getFileExtension(file.name));
}

export function createAttachment(file: File): VizoraAttachment {
  const kind = getAttachmentKind(file);

  return {
    id: `${Date.now()}-${crypto.randomUUID()}`,
    file,
    name: file.name,
    size: file.size,
    mimeType: file.type,
    kind,
    previewUrl: kind === "image" ? URL.createObjectURL(file) : undefined
  };
}

export function formatAttachmentSize(size: number): string {
  if (size < 1024 * 1024) {
    return `${Math.max(1, Math.round(size / 1024))} KB`;
  }

  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

