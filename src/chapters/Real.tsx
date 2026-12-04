/**
 * Chapter 8: Real black holes. Three that science has actually observed: Sagittarius A* and M87* (imaged by the
 * Event Horizon Telescope) and GW150914 (the first merger heard by LIGO). Mass and horizon radius are computed from
 * src/content/facts.ts with the tested physics; distances, dates and the story of each are in the locale files.
 * Each entry links to its source.
 */

import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChapterBody } from '../components/Glossary'
import { Picker } from '../components/widgets/Picker'
import { Readout } from '../components/widgets/Readout'
import { formatLength, formatMass } from '../components/widgets/format'
import '../components/widgets/widgets.css'
import { REAL_BLACK_HOLES } from '../content/facts'
import { schwarzschildRadius } from '../physics/blackHole'
import { M_SUN } from '../physics/constants'

export function Real() {
  const { t, i18n } = useTranslation()
  const lang = i18n.resolvedLanguage ?? 'en'
  const [id, setId] = useState<string>(REAL_BLACK_HOLES[0].id)
  const bh = REAL_BLACK_HOLES.find((b) => b.id === id) ?? REAL_BLACK_HOLES[0]
  const mass = bh.massSolar * M_SUN
  const base = `chapters.real.widget.items.${bh.id}`

  return (
    <>
      <ChapterBody k="chapters.real.body" />
      <div className="widget">
        <Picker
          name="real-bh"
          legend={t('chapters.real.widget.legend')}
          options={REAL_BLACK_HOLES.map((b) => ({ id: b.id, label: t(`chapters.real.widget.items.${b.id}.name`) }))}
          value={id}
          onChange={setId}
        />
        <dl className="readouts">
          <Readout label={t('chapters.real.widget.mass')}>{formatMass(mass, lang)}</Readout>
          <Readout label={t('chapters.real.widget.radius')}>{formatLength(schwarzschildRadius(mass), lang)}</Readout>
          <Readout label={t('chapters.real.widget.distance')}>{t(`${base}.distance`)}</Readout>
        </dl>
        <p className="widget__note" aria-live="polite">
          {t(`${base}.how`)} {t(`${base}.desc`)}
        </p>
        <a className="widget__link" href={bh.sourceUrl} target="_blank" rel="noopener noreferrer">
          {t('chapters.real.widget.source')}
        </a>
      </div>
    </>
  )
}
