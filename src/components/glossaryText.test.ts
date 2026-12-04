import { describe, expect, it } from 'vitest'
import en from '../locales/en.json'
import ja from '../locales/ja.json'
import { splitTerms } from './glossaryText'

describe('splitTerms', () => {
  it('returns plain text unchanged', () => expect(splitTerms('no terms here')).toEqual(['no terms here']))
  it('splits markers out of the text', () => {
    expect(splitTerms('a [[x|big term]] and [[y|another]].')).toEqual([
      'a ',
      { id: 'x', label: 'big term' },
      ' and ',
      { id: 'y', label: 'another' },
      '.',
    ])
  })
  it('handles a marker at the very start and end', () => {
    expect(splitTerms('[[x|one]]')).toEqual([{ id: 'x', label: 'one' }])
  })
})

describe('glossary markers in the locale files', () => {
  for (const [lang, dict] of [
    ['en', en],
    ['ja', ja],
  ] as const) {
    it(`${lang}: every marker has a definition, and no stray brackets remain`, () => {
      const strings = Object.values(dict.chapters).flatMap((c) => JSON.stringify(c).match(/\[\[[^\]]*\]\]/g) ?? [])
      expect(strings.length).toBeGreaterThan(0)
      const glossary = dict.glossary as Record<string, string>
      for (const m of strings) {
        const id = /^\[\[(\w+)\|[^\]]+\]\]$/.exec(m)?.[1]
        expect(id, m).toBeTruthy()
        expect(glossary[id!], m).toBeTruthy()
      }
    })
  }
  it('both languages use the same set of terms', () => {
    expect(Object.keys(ja.glossary).sort()).toEqual(Object.keys(en.glossary).sort())
  })
})
