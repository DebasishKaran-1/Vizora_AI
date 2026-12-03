import type { LogoConceptProps } from "./types";

export function Concept05({ className, size = 64 }: LogoConceptProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <path d="M14 12H50V24H14V12Z" />
      <path d="M14 40H50V52H14V40Z" />
      <path d="M14 24H30V40H14V24Z" />
      <path d="M38 24H50V40H38V24Z" />
    </svg>
  );
}
