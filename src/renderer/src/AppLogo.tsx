// Rubicon's "R", the same drawing as the app icon (build/icon.svg), in the
// sidebar's colours: the square is the text colour, the letter the page colour.

export function AppLogo(): React.JSX.Element {
  return (
    <svg viewBox="32 32 448 448" width="100%" height="100%" aria-hidden="true">
      <defs>
        <clipPath id="rubicon-cap">
          <rect x="0" y="150" width="512" height="212" />
        </clipPath>
      </defs>
      <rect x="32" y="32" width="448" height="448" rx="112" fill="var(--text)" />
      <g transform="translate(-20 0)" clipPath="url(#rubicon-cap)" fill="none" stroke="var(--bg)" strokeLinejoin="round">
        <line x1="217" y1="110" x2="217" y2="402" strokeWidth="42" />
        <path d="M217 171 H289.05 A39.95 39.95 0 0 1 289.05 250.9 H217" strokeWidth="42" />
        <line x1="279.72" y1="250.9" x2="380.64" y2="417.55" strokeWidth="44" />
      </g>
    </svg>
  )
}
