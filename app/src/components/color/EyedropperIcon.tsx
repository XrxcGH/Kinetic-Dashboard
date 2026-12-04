// The color picker's eyedropper icon (16 px grid, currentColor, decorative: its button carries the aria-label).
// It lives here, not in components/icons.tsx, so the picker stays a self-contained folder (THEME-SPEC 3.6).
export function EyedropperIcon({ size = 16 }: { size?: number }) {
  return (
    <svg
      className="kicon"
      viewBox="0 0 16 16"
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
      style={{ flex: 'none', display: 'inline-block', verticalAlign: '-0.16em' }}
    >
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth={1.6}
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M9.2 4.4l2.4 2.4M10.3 2.9a1.7 1.7 0 0 1 2.4 2.4l-1.1 1.1-2.4-2.4zM9.9 5.7L4.2 11.4 3.4 13l-.4.6.4.4.6-.4 1.6-.8 5.7-5.7"
      />
    </svg>
  );
}
