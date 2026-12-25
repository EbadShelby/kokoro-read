interface LogoProps {
  className?: string;
}

export function Logo({ className = 'h-6 w-6' }: LogoProps) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <g
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M4.5 9C8 8 12.4 8.5 16 10.6C19.6 8.5 24 8 27.5 9V22.8C24 21.8 19.6 22.3 16 24.4C12.4 22.3 8 21.8 4.5 22.8V9Z" />
        <path d="M16 10.6V24.4" strokeOpacity="0.5" />
        <path d="M8 14.2H12.8" />
        <path d="M8 18H11.4" strokeOpacity="0.5" />
        <path d="M19.2 14.5V17.7" />
        <path d="M21.7 12.6V19.6" />
        <path d="M24.2 14.8V17.4" />
      </g>
    </svg>
  );
}
