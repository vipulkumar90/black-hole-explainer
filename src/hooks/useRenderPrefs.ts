/**
 * The sandbox's picture preferences: Quality (auto | high), Look (real | cinematic) and the star switch. Remembered in localStorage
 * under `bhx-quality`, `bhx-look` and `bhx-star` (prefixed: every GitHub Pages site shares one storage). Bad or blocked storage
 * falls back to the defaults, so the page never breaks.
 */

import { useCallback, useState } from 'react'

export type Quality = 'auto' | 'high'
export type Look = 'real' | 'cinematic'

const QUALITY_KEY = 'bhx-quality'
const LOOK_KEY = 'bhx-look'
const STAR_KEY = 'bhx-star' // '1' | '0'; the illustrative companion star, on by default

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

function readStar(): boolean {
  try {
    return localStorage.getItem(STAR_KEY) !== '0'
  } catch {
    return true
  }
}

export function useRenderPrefs() {
  const [quality, setQ] = useState<Quality>(() => read(QUALITY_KEY, ['auto', 'high'], 'auto'))
  const [look, setL] = useState<Look>(() => read(LOOK_KEY, ['real', 'cinematic'], 'real'))
  const setQuality = useCallback((q: Quality) => (write(QUALITY_KEY, q), setQ(q)), [])
  const setLook = useCallback((l: Look) => (write(LOOK_KEY, l), setL(l)), [])
  const [star, setS] = useState(readStar)
  const setStar = useCallback((on: boolean) => (write(STAR_KEY, on ? '1' : '0'), setS(on)), [])
  return { quality, look, star, setQuality, setLook, setStar }
}
