import { DragEvent, KeyboardEvent, useState } from "react";
import type { VizoraAttachment } from "../../types/attachment";
import { AgentModeIcon, ArrowUpIcon, PlusIcon } from "../icons";
import { AttachmentList } from "./AttachmentList";
import { AttachmentMenu } from "./AttachmentMenu";

type UploadRequestKind = "image" | "pdf" | "spreadsheet" | "other";

interface PromptComposerProps {
  attachments: VizoraAttachment[];
  message: string | null;
  newAttachmentIds: string[];
  prompt: string;
  attachmentError: string | null;
  isSubmitting?: boolean;
  onAddFiles: (files: FileList | File[]) => void;
  onRemoveAttachment: (id: string) => void;
  onRequestBrowserUpload: (kind: UploadRequestKind) => void;
  onPromptChange: (value: string) => void;
  onSubmit: () => void;
}

export function PromptComposer({
  attachments,
  attachmentError,
  message,
  newAttachmentIds,
  prompt,
  isSubmitting = false,
  onAddFiles,
  onRemoveAttachment,
  onRequestBrowserUpload,
  onPromptChange,
  onSubmit
}: PromptComposerProps) {
  const [isFocused, setIsFocused] = useState(false);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const canSubmit = !isSubmitting && (prompt.trim().length > 0 || attachments.length > 0);

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Enter" || event.shiftKey) {
      return;
    }

    event.preventDefault();
    onSubmit();
  }

  function handleDragOver(event: DragEvent<HTMLDivElement>) {
    if (event.dataTransfer.types.includes("Files")) {
      event.preventDefault();
      setIsDraggingFile(true);
    }
  }

  function handleDragLeave(event: DragEvent<HTMLDivElement>) {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setIsDraggingFile(false);
    }
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setIsDraggingFile(false);

    if (event.dataTransfer.files.length > 0) {
      onAddFiles(event.dataTransfer.files);
    }
  }

  const composerClassName = ["composer", isFocused ? "focused" : "", isDraggingFile ? "drag-active" : ""]
    .filter(Boolean)
    .join(" ");

  return (
    <section className="ask-section" aria-labelledby="ask-title">
      <div className="ask-heading">
        <span id="ask-title">Ask Vizora</span>
      </div>

      <div className={composerClassName} onDragOver={handleDragOver} onDragLeave={handleDragLeave} onDrop={handleDrop}>
        <AttachmentList attachments={attachments} newAttachmentIds={newAttachmentIds} onRemove={onRemoveAttachment} />

        <textarea
          className="composer-input"
          value={prompt}
          onChange={(event) => onPromptChange(event.target.value)}
          onFocus={() => setIsFocused(true)}
          onBlur={() => setIsFocused(false)}
          onKeyDown={handleKeyDown}
          placeholder="What do you want to understand about your data?"
          rows={5}
        />

        <div className="composer-toolbar">
          <div className="attachment-control">
            <button
              className="composer-tool-button"
              type="button"
              aria-label="Add attachment"
              aria-haspopup="menu"
              aria-expanded={isMenuOpen}
              onClick={() => setIsMenuOpen((value) => !value)}
            >
              <PlusIcon className="small-icon" />
            </button>
            <AttachmentMenu
              isOpen={isMenuOpen}
              onClose={() => setIsMenuOpen(false)}
              onRequestBrowserUpload={(kind) => {
                onRequestBrowserUpload(kind);
                setIsMenuOpen(false);
              }}
            />
          </div>

          <div className="agent-mode" aria-label="Agent mode">
            <AgentModeIcon className="agent-icon" />
            <span>Agent</span>
          </div>

          <button
            className={canSubmit ? "submit-button active" : "submit-button"}
            type="button"
            onClick={onSubmit}
            disabled={!canSubmit}
            aria-label="Submit prompt"
          >
            <ArrowUpIcon className="submit-icon" />
          </button>
        </div>
      </div>

      {attachmentError ? <p className="system-message error composer-message">{attachmentError}</p> : null}
      {message ? <p className="system-message composer-message">{message}</p> : null}
    </section>
  );
}
