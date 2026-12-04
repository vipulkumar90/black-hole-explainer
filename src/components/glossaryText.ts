/** Splits a locale string with [[id|text]] glossary markers into plain strings and term parts. */

export type TextPart = string | { id: string; label: string }

const MARKER = /\[\[(\w+)\|([^\]]+)\]\]/g

export function splitTerms(text: string): TextPart[] {
  const parts: TextPart[] = []
  let last = 0
  for (const m of text.matchAll(MARKER)) {
    if (m.index > last) parts.push(text.slice(last, m.index))
    parts.push({ id: m[1], label: m[2] })
    last = m.index + m[0].length
  }
  if (last < text.length) parts.push(text.slice(last))
  return parts
}
