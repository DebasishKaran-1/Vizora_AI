import type { LogoConceptProps } from "./types";

export function Concept04({ className, size = 64 }: LogoConceptProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <path d="M15 15H45C50.5 15 54 18.5 54 24V49H23C17.5 49 14 45.5 14 40V15H15Z" />
      <path className="logo-cut" d="M25 25H44V39H25V25Z" />
      <path className="logo-cut" d="M43 39L54 49H38L31 42L43 39Z" />
    </svg>
  );
}
