import type { LogoConceptProps } from "./types";

export function Concept01({ className, size = 64 }: LogoConceptProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <path d="M18 14H29L21 50H10L18 14Z" />
      <path d="M35 10H46L36 54H25L35 10Z" />
      <path d="M49 22H56L51 44H44L49 22Z" />
    </svg>
  );
}
