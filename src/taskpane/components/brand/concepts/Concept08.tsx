import type { LogoConceptProps } from "./types";

export function Concept08({ className, size = 64 }: LogoConceptProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <path d="M16 12H28V52H16V12Z" />
      <path d="M36 12H48V52H36V12Z" />
      <path className="logo-cut" d="M16 26H48V38H16V26Z" />
      <path d="M26 26H38V38H26V26Z" />
    </svg>
  );
}
