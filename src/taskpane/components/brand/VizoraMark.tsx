interface VizoraMarkProps {
  className?: string;
  size?: number;
  variant?: "color" | "monochrome";
}

export function VizoraMark({ className, size = 32, variant = "color" }: VizoraMarkProps) {
  const isMonochrome = variant === "monochrome";
  const primary = isMonochrome ? "currentColor" : "#F4F8FF";
  const accent = isMonochrome ? "currentColor" : "#0A84FF";
  const secondary = isMonochrome ? "currentColor" : "#77C3FF";

  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <path d="M7 8.5C7 7.67 7.67 7 8.5 7H22.5C23.33 7 24 7.67 24 8.5V12H19.4V11.6H11.6V19.4H12V24H8.5C7.67 24 7 23.33 7 22.5V8.5Z" fill={primary} />
      <path d="M20 13H25V23.5C25 24.33 24.33 25 23.5 25H13V20H20V13Z" fill={accent} />
      <path d="M12.2 22.25L22.25 12.2L25.8 15.75L15.75 25.8L12.2 22.25Z" fill={secondary} />
    </svg>
  );
}
