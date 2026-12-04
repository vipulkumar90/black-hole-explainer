/**
 * Glossary terms inside running text. A locale string marks a term as [[id|visible text]]; RichText turns each marker
 * into a Term: a dotted-underlined button that opens a short definition (glossary.<id> in the locale files).
 * Opens on tap, click, Enter/Space, keyboard focus is kept on the button; a mouse hover also shows it.
 * Esc or a press outside closes it. The popover is nudged to stay inside the viewport.
 */

import { Fragment, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import './Glossary.css'
import { splitTerms } from './glossaryText'

function Term({ id, children }: { id: string; children: string }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLSpanElement>(null)
  const pop = useRef<HTMLSpanElement>(null)
  const popId = useId()
  const hovering = useRef(false) // mouse is over the term
  const pinned = useRef(false) // a click while hovering keeps the definition open after the mouse leaves

  useEffect(() => {
    if (!open) return
    const close = () => {
      pinned.current = false
      setOpen(false)
    }
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) close()
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close()
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  // Keep the popover on screen: measure it once it is shown and shift it back inside an 8 px margin.
  useEffect(() => {
    const el = pop.current
    if (!open || !el) return
    el.style.setProperty('--shift', '0px')
    const r = el.getBoundingClientRect()
    const margin = 8
    const shift = r.right > innerWidth - margin ? innerWidth - margin - r.right : r.left < margin ? margin - r.left : 0
    el.style.setProperty('--shift', `${shift}px`)
  }, [open])

  return (
    <span
      ref={root}
      className="term"
      onPointerEnter={(e) => {
        if (e.pointerType !== 'mouse') return
        hovering.current = true
        setOpen(true)
      }}
      onPointerLeave={(e) => {
        if (e.pointerType !== 'mouse') return
        hovering.current = false
        if (!pinned.current) setOpen(false)
      }}
    >
      <button
        type="button"
        className="term__btn"
        aria-expanded={open}
        aria-describedby={popId}
        onClick={() => {
          if (hovering.current && !pinned.current) {
            pinned.current = true // already open from the hover: a click pins it rather than closing it
            setOpen(true)
          } else {
            pinned.current = false
            setOpen(!open)
          }
        }}
      >
        {children}
      </button>
      <span ref={pop} id={popId} role="tooltip" className="term__pop" hidden={!open}>
        {t(`glossary.${id}`)}
      </span>
    </span>
  )
}

/** Plain text with [[id|text]] markers turned into glossary terms. */
export function RichText({ text }: { text: string }) {
  return (
    <>
      {splitTerms(text).map((p, i) =>
        typeof p === 'string' ? (
          <Fragment key={i}>{p}</Fragment>
        ) : (
          <Term key={i} id={p.id}>
            {p.label}
          </Term>
        ),
      )}
    </>
  )
}

/** The chapter's opening paragraph, with glossary terms. */
export function ChapterBody({ k }: { k: string }) {
  const { t } = useTranslation()
  return (
    <p className="chapter__body">
      <RichText text={t(k)} />
    </p>
  )
}
