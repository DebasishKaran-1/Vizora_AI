import { useEffect, useRef } from "react";
import { FileIcon, ImageIcon, PlusIcon, TableIcon } from "../icons";

type AttachmentPickerKind = "image" | "pdf" | "spreadsheet" | "other";

interface AttachmentMenuProps {
  isOpen: boolean;
  onClose: () => void;
  onRequestBrowserUpload: (kind: AttachmentPickerKind) => void;
}

const menuItems: {
  kind: AttachmentPickerKind;
  label: string;
  description: string;
  icon: "image" | "pdf" | "spreadsheet" | "other";
}[] = [
  {
    kind: "image",
    label: "Image",
    description: "PNG, JPG, WEBP",
    icon: "image"
  },
  {
    kind: "pdf",
    label: "PDF",
    description: "Reports and references",
    icon: "pdf"
  },
  {
    kind: "spreadsheet",
    label: "Spreadsheet",
    description: "CSV, XLSX, XLS",
    icon: "spreadsheet"
  },
  {
    kind: "other",
    label: "Other file",
    description: "TXT or JSON",
    icon: "other"
  }
];

function MenuIcon({ icon }: { icon: (typeof menuItems)[number]["icon"] }) {
  if (icon === "image") {
    return <ImageIcon className="menu-icon" />;
  }

  if (icon === "spreadsheet") {
    return <TableIcon className="menu-icon" />;
  }

  if (icon === "pdf") {
    return <FileIcon className="menu-icon" />;
  }

  return <PlusIcon className="menu-icon" />;
}

export function AttachmentMenu({ isOpen, onClose, onRequestBrowserUpload }: AttachmentMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    function handlePointerDown(event: MouseEvent) {
      const target = event.target as HTMLElement;

      if (!menuRef.current?.contains(target) && !target.closest(".attachment-control")) {
        onClose();
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onClose();
      }
    }

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen, onClose]);

  return (
    <div className={isOpen ? "attachment-menu open" : "attachment-menu closed"} ref={menuRef} role="menu" aria-label="Add context">
      <div className="attachment-menu-title">Add context</div>
      {menuItems.map((item) => (
        <button className="attachment-menu-item" type="button" role="menuitem" key={item.kind} onClick={() => onRequestBrowserUpload(item.kind)}>
          <MenuIcon icon={item.icon} />
          <span>
            <strong>{item.label}</strong>
            <small>{item.description}</small>
          </span>
        </button>
      ))}
    </div>
  );
}
