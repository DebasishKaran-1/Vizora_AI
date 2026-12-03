import type { LogoConceptProps } from "./types";

export function Concept06({ className, size = 64 }: LogoConceptProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <rect x="12" y="14" width="40" height="9" rx="4.5" />
      <rect x="20" y="28" width="32" height="9" rx="4.5" />
      <rect x="12" y="42" width="28" height="9" rx="4.5" />
    </svg>
  );
}
