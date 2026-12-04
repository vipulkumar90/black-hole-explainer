/**
 * Chapter 7: Falling in (spaghettification). Pick a black hole (10 Suns or the Milky Way's 4.3-million-Sun Sgr A*)
 * and a distance; the widget shows how much harder gravity pulls on your feet than your head, in units of Earth
 * gravity, on a log bar. Near a small hole it is hopelessly large; at the horizon of a huge one it is a whisper.
 * Numbers come from physics/blackHole.ts via fallingData.ts.
 */

import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChapterBody } from '../components/Glossary'
import { Meter } from '../components/widgets/Meter'
import { Picker } from '../components/widgets/Picker'
import { Readout } from '../components/widgets/Readout'
import { Slider } from '../components/widgets/Slider'
import { formatG, formatNumber } from '../components/widgets/format'
import { fromSlider, toSlider } from '../components/widgets/logSlider'
import '../components/widgets/widgets.css'
import { HOLES, X_MAX, X_MIN, stretchInG, stretchStage } from './fallingData'

const STEPS = 1000
const BAR_MIN = 1e-6 // bar range in g: from a whisper to 10⁹ g
const BAR_MAX = 1e9

export function Falling() {
  const { t, i18n } = useTranslation()
  const lang = i18n.resolvedLanguage ?? 'en'
  const [holeId, setHoleId] = useState<string>(HOLES[0].id)
  const [pos, setPos] = useState(0) // start right at the horizon
  const hole = HOLES.find((h) => h.id === holeId) ?? HOLES[0]
  const x = fromSlider(pos / STEPS, X_MIN, X_MAX)
  const g = stretchInG(hole.mass, x)

  return (
    <>
      <ChapterBody k="chapters.falling.body" />
      <div className="widget">
        <Picker
          name="falling-hole"
          legend={t('chapters.falling.widget.legend')}
          options={HOLES.map((h) => ({ id: h.id, label: t(`chapters.falling.widget.holes.${h.id}`) }))}
          value={holeId}
          onChange={setHoleId}
        />
        <Slider
          id="falling-distance"
          label={t('chapters.falling.widget.distance')}
          value={pos}
          min={0}
          max={STEPS}
          onChange={setPos}
          valueText={formatNumber(x, lang, x < 10 ? 2 : x < 100 ? 1 : 0)}
          describedBy="falling-note"
        />
        <Meter fraction={toSlider(g, BAR_MIN, BAR_MAX)} endLabel={t('chapters.falling.widget.barEnd')} />
        <dl className="readouts">
          <Readout label={t('chapters.falling.widget.stretch')}>{formatG(g, lang)}</Readout>
        </dl>
        <p id="falling-note" className="widget__note" aria-live="polite">
          {t(`chapters.falling.widget.stage.${stretchStage(g)}`)}
        </p>
      </div>
    </>
  )
}
