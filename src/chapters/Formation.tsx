/**
 * Chapter 2: How black holes form. A log-scale mass slider (0.5–100 solar masses) shows what a star leaves
 * behind: white dwarf, neutron star or black hole. The coloured strip under the slider marks the cut-offs
 * from physics/blackHole.ts, so the picture and the answer always agree. The text says "roughly": the real
 * boundaries depend on a star's composition, spin and companions.
 */

import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChapterBody } from '../components/Glossary'
import { Readout } from '../components/widgets/Readout'
import { Slider } from '../components/widgets/Slider'
import { formatNumber } from '../components/widgets/format'
import { fromSlider, toSlider } from '../components/widgets/logSlider'
import '../components/widgets/widgets.css'
import { NEUTRON_STAR_MAX, WHITE_DWARF_MAX, remnantForStar } from '../physics/blackHole'

const MIN = 0.5
const MAX = 100
const STEPS = 1000 // slider resolution (positions 0..1000 map to MIN..MAX on a log scale)

const ZONES = [
  { id: 'white-dwarf', from: 0, to: toSlider(WHITE_DWARF_MAX, MIN, MAX) },
  { id: 'neutron-star', from: toSlider(WHITE_DWARF_MAX, MIN, MAX), to: toSlider(NEUTRON_STAR_MAX, MIN, MAX) },
  { id: 'black-hole', from: toSlider(NEUTRON_STAR_MAX, MIN, MAX), to: 1 },
] as const

export function Formation() {
  const { t, i18n } = useTranslation()
  const lang = i18n.resolvedLanguage ?? 'en'
  const [pos, setPos] = useState(Math.round(toSlider(1, MIN, MAX) * STEPS)) // start at 1 solar mass: our Sun
  const mass = fromSlider(pos / STEPS, MIN, MAX)
  // Judge the number the reader sees (rounded), so "8.0 M☉" never sits on the wrong side of the 8 M☉ cut-off.
  const shown = Number(mass.toFixed(mass < 10 ? 1 : 0))
  const remnant = remnantForStar(shown)
  const massText = `${formatNumber(shown, lang, mass < 10 ? 1 : 0)} M☉`

  return (
    <>
      <ChapterBody k="chapters.formation.body" />
      <div className="widget">
        <Slider
          id="formation-mass"
          label={t('chapters.formation.widget.mass')}
          value={pos}
          min={0}
          max={STEPS}
          onChange={setPos}
          valueText={massText}
          describedBy="formation-note"
        />
        <div className="zones" aria-hidden="true">
          {ZONES.map((z) => (
            <div
              key={z.id}
              className={`zones__seg ${z.id === remnant ? 'is-active' : ''}`}
              style={{ flexGrow: z.to - z.from }}
            >
              {t(`chapters.formation.widget.remnants.${z.id}.zone`)}
            </div>
          ))}
        </div>
        <dl className="readouts">
          <Readout label={t('chapters.formation.widget.leaves')}>
            {t(`chapters.formation.widget.remnants.${remnant}.name`)}
          </Readout>
        </dl>
        <p id="formation-note" className="widget__note" aria-live="polite">
          {t(`chapters.formation.widget.remnants.${remnant}.desc`)}
        </p>
      </div>
    </>
  )
}
