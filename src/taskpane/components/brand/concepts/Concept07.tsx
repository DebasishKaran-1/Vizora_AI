import type { LogoConceptProps } from "./types";

export function Concept07({ className, size = 64 }: LogoConceptProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <path d="M14 27H50V37H14V27Z" />
      <path d="M27 14H37V50H27V14Z" />
      <path d="M40 10H50L24 54H14L40 10Z" />
    </svg>
  );
}
