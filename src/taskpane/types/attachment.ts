export type AttachmentKind = "image" | "pdf" | "spreadsheet" | "text" | "other";

export interface VizoraAttachment {
  id: string;
  file?: File;
  name: string;
  size: number;
  mimeType: string;
  kind: AttachmentKind;
  previewUrl?: string;
}
