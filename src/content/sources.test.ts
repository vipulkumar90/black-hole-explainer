import { describe, expect, it } from 'vitest'
import en from '../locales/en.json'
import ja from '../locales/ja.json'
import { APPROXIMATIONS, SOURCES } from './sources'
import { REAL_BLACK_HOLES } from './facts'

describe('sources', () => {
  it('every link is https and unique', () => {
    const urls = SOURCES.map((s) => s.url)
    for (const u of urls) expect(u).toMatch(/^https:\/\//)
    expect(new Set(urls).size).toBe(urls.length)
  })
  it('every real black hole in the story has its source listed here', () => {
    for (const b of REAL_BLACK_HOLES) expect(SOURCES.map((s) => s.url)).toContain(b.sourceUrl)
  })
  for (const [lang, dict] of [
    ['en', en],
    ['ja', ja],
  ] as const) {
    it(`${lang}: every source and approximation has text`, () => {
      const items = dict.sources.items as Record<string, { title: string; note: string }>
      for (const s of SOURCES) {
        expect(items[s.id]?.title, s.id).toBeTruthy()
        expect(items[s.id]?.note, s.id).toBeTruthy()
      }
      const approx = dict.sources.approx as Record<string, string>
      for (const a of APPROXIMATIONS) expect(approx[a], a).toBeTruthy()
    })
  }
})
