import type { VizoraAttachment } from "../../types/attachment";
import { formatAttachmentSize, getFileExtension } from "../../utils/attachments";
import { FileIcon, TableIcon } from "../icons";

interface AttachmentItemProps {
  attachment: VizoraAttachment;
  isNew?: boolean;
  onRemove: (id: string) => void;
}

function getAttachmentLabel(attachment: VizoraAttachment): string {
  if (attachment.kind === "pdf") {
    return "PDF";
  }

  if (attachment.kind === "spreadsheet") {
    return getFileExtension(attachment.name).toUpperCase() || "SHEET";
  }

  if (attachment.kind === "text") {
    return getFileExtension(attachment.name).toUpperCase() || "TEXT";
  }

  return attachment.kind.toUpperCase();
}

export function AttachmentItem({ attachment, isNew = false, onRemove }: AttachmentItemProps) {
  return (
    <div className={isNew ? "attachment-item attachment-item-new" : "attachment-item"}>
      {attachment.kind === "image" && attachment.previewUrl ? (
        <img className="attachment-preview" src={attachment.previewUrl} alt="" />
      ) : (
        <div className="attachment-file-icon">{attachment.kind === "spreadsheet" ? <TableIcon /> : <FileIcon />}</div>
      )}
      <div className="attachment-copy">
        <span className="attachment-kind">{getAttachmentLabel(attachment)}</span>
        <span className="attachment-name" title={attachment.name}>
          {attachment.name}
        </span>
        <span className="attachment-size">{formatAttachmentSize(attachment.size)}</span>
      </div>
      <button className="attachment-remove" type="button" onClick={() => onRemove(attachment.id)} aria-label={`Remove ${attachment.name}`}>
        ×
      </button>
    </div>
  );
}
