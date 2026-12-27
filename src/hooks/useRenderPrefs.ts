/**
 * The sandbox's picture preferences: Quality (low | auto | high) and Look (real | cinematic). Remembered in localStorage
 * under `bhx-quality` and `bhx-look` (prefixed: every GitHub Pages site shares one storage). Bad or blocked storage
 * falls back to the defaults, so the page never breaks.
 */

import { useCallback, useState } from 'react'

export type Quality = 'low' | 'auto' | 'high'
export type Look = 'real' | 'cinematic'

const QUALITY_KEY = 'bhx-quality'
const LOOK_KEY = 'bhx-look'
// No star preference: the star exists only while "Feed it a star" runs (the old `bhx-star` key is no longer read).

function read<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const v = localStorage.getItem(key)
    return allowed.includes(v as T) ? (v as T) : fallback
  } catch {
    return fallback
  }
}

function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* private mode or blocked: the choice just lasts for this visit */
  }
}

export function useRenderPrefs() {
  const [quality, setQ] = useState<Quality>(() => read(QUALITY_KEY, ['low', 'auto', 'high'], 'auto'))
  const [look, setL] = useState<Look>(() => read(LOOK_KEY, ['real', 'cinematic'], 'real'))
  const setQuality = useCallback((q: Quality) => (write(QUALITY_KEY, q), setQ(q)), [])
  const setLook = useCallback((l: Look) => (write(LOOK_KEY, l), setL(l)), [])
  return { quality, look, setQuality, setLook }
}
