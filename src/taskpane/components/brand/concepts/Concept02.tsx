import type { LogoConceptProps } from "./types";

export function Concept02({ className, size = 64 }: LogoConceptProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true">
      <path d="M17 13H37" />
      <path d="M47 13V31" />
      <path d="M47 43V51H28" />
      <path d="M17 51V33" />
      <path d="M17 23V13" />
    </svg>
  );
}
