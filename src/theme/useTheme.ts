/**
 * Light/dark theme state. The theme is stored as data-theme="light|dark" on <html>; all colours in
 * tokens.css switch on that attribute. index.html sets it before first paint, so there's no flash.
 */

import { useCallback, useEffect, useState } from 'react'

export type Theme = 'light' | 'dark'

/** Same key as the inline script in index.html. Prefixed: all github.io projects share localStorage. */
export const THEME_KEY = 'bhx-theme'

const root = () => document.documentElement
const current = (): Theme => (root().dataset.theme === 'light' ? 'light' : 'dark')

export function useTheme() {
  const [theme, setThemeState] = useState<Theme>(current)

  const setTheme = useCallback((next: Theme) => {
    root().dataset.theme = next
    try {
      localStorage.setItem(THEME_KEY, next)
    } catch {
      /* private mode: theme still applies for this visit */
    }
    setThemeState(next)
  }, [])

  // Follow OS changes only while the user hasn't chosen explicitly.
  useEffect(() => {
    const mq = matchMedia('(prefers-color-scheme: light)')
    const onChange = () => {
      try {
        if (localStorage.getItem(THEME_KEY)) return
      } catch {
        /* storage blocked: treat as "no saved choice" and follow the OS */
      }
      root().dataset.theme = mq.matches ? 'light' : 'dark'
      setThemeState(current())
    }
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  // Keep the phone's address-bar colour in step with the page (the theme can be changed after load).
  useEffect(() => {
    const bg = getComputedStyle(root()).getPropertyValue('--bg').trim()
    if (bg) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bg)
  }, [theme])

  const toggle = useCallback(() => setTheme(theme === 'dark' ? 'light' : 'dark'), [theme, setTheme])

  return { theme, setTheme, toggle }
}
