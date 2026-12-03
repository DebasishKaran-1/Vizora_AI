import type { VizoraAttachment } from "../../types/attachment";
import { AttachmentItem } from "./AttachmentItem";

interface AttachmentListProps {
  attachments: VizoraAttachment[];
  newAttachmentIds: string[];
  onRemove: (id: string) => void;
}

export function AttachmentList({ attachments, newAttachmentIds, onRemove }: AttachmentListProps) {
  if (attachments.length === 0) {
    return null;
  }

  return (
    <div className="attachment-list" aria-label="Attached files">
      {attachments.map((attachment) => (
        <AttachmentItem attachment={attachment} isNew={newAttachmentIds.includes(attachment.id)} key={attachment.id} onRemove={onRemove} />
      ))}
    </div>
  );
}
