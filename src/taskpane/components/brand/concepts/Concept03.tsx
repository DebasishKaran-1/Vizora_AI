import type { LogoConceptProps } from "./types";

export function Concept03({ className, size = 64 }: LogoConceptProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <path d="M28 8H38V56H28V8Z" />
      <path d="M12 43L45 10L52 17L19 50L12 43Z" />
      <path d="M14 17L21 10L52 41L45 48L14 17Z" />
    </svg>
  );
}
