/**
 * Light/dark switch drawn as an eclipse: in dark mode a shadow disc slides over the sun → crescent moon.
 * The actual theme logic lives in src/theme/useTheme.ts.
 */

import { useId } from 'react'
import { useTheme } from '../theme/useTheme'
import './ThemeToggle.css'

type Props = { labels?: { toDark: string; toLight: string } }

/** Sun/moon as an eclipse: the "moon" disc slides over the sun in dark mode. */
export function ThemeToggle({ labels = { toDark: 'Switch to dark mode', toLight: 'Switch to light mode' } }: Props) {
  const { theme, toggle } = useTheme()
  const maskId = useId()
  const label = theme === 'dark' ? labels.toLight : labels.toDark
  return (
    <button type="button" className="theme-toggle" onClick={toggle} aria-label={label} title={label}>
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
        <mask id={maskId}>
          <rect width="24" height="24" fill="white" />
          <circle className="theme-toggle__shadow" cx="17" cy="7" r="7" fill="black" />
        </mask>
        <circle cx="12" cy="12" r="6.5" fill="currentColor" mask={`url(#${maskId})`} />
        <g className="theme-toggle__rays" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
          <path d="M12 1.5v2M12 20.5v2M1.5 12h2M20.5 12h2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M4.6 19.4 6 18M18 6l1.4-1.4" />
        </g>
      </svg>
    </button>
  )
}
