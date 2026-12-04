/**
 * Guards the translations: fails if a key exists in one language but not the other,
 * or if any string is empty. Catches "forgot to translate" mistakes before deploy.
 */

import { describe, expect, it } from 'vitest'
import en from './en.json'
import ja from './ja.json'

const keys = (o: object, prefix = ''): string[] =>
  Object.entries(o).flatMap(([k, v]) =>
    v && typeof v === 'object' ? keys(v, `${prefix}${k}.`) : [`${prefix}${k}`],
  )

describe('locales', () => {
  it('ja has exactly the same keys as en', () => {
    expect(keys(ja).sort()).toEqual(keys(en).sort())
  })

  it('has no empty strings', () => {
    for (const [name, dict] of Object.entries({ en, ja })) {
      const flat = JSON.stringify(dict)
      expect(flat, name).not.toMatch(/:""/)
    }
  })
})
