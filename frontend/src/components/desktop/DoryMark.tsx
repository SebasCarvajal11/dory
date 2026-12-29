export function DoryMark({
  size = 16,
  className = "",
}: {
  size?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <rect width="24" height="24" rx="6" fill="currentColor" fillOpacity="0.16" />
      <path
        d="M5.5 13.5C7.6 10 11.2 8.2 15.8 8.8C17.1 9 18.2 9.7 19 10.6C17.9 11.3 17.3 12 17.3 12C17.3 12 17.9 12.7 19 13.4C18.2 14.3 17.1 15 15.8 15.2C11.2 15.8 7.6 14 5.5 13.5Z"
        fill="currentColor"
      />
      <circle cx="10.2" cy="11.6" r="1" fill="#0b1830" />
    </svg>
  );
}
