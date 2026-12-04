/**
 * Chapter 5: The accretion disk. Two controls steer the live black hole: the viewing angle (from edge-on to
 * almost face-on, which shows how gravity lets you see the disk's far side above and below the hole) and a
 * Doppler on/off switch (gas moving toward us on one side is brighter and bluer, the other side dimmer and redder).
 * Same wide-screen / phone arrangement as Chapter 4 (see ScenePanel).
 */

import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChapterBody } from '../components/Glossary'
import { Picker } from '../components/widgets/Picker'
import { ScenePanel } from '../components/widgets/ScenePanel'
import { Slider } from '../components/widgets/Slider'
import '../components/widgets/widgets.css'
import { DEFAULT_ORBIT } from '../scene/camera'

export function Disk() {
  const { t } = useTranslation()
  const [deg, setDeg] = useState(25)
  const [doppler, setDoppler] = useState<'on' | 'off'>('on')
  // Stable object so the renderer is only re-targeted when the angle really changes.
  const orbit = useMemo(() => ({ ...DEFAULT_ORBIT, el: (deg * Math.PI) / 180 }), [deg])

  return (
    <>
      <ChapterBody k="chapters.disk.body" />
      <div className="widget">
        <ScenePanel chapter="disk" orbit={orbit} doppler={doppler === 'on' ? 1 : 0} />
        <Slider
          id="disk-angle"
          label={t('chapters.disk.widget.angle')}
          value={deg}
          min={0}
          max={84} // the camera stops at ~84.8° (EL_LIMIT)
          onChange={setDeg}
          valueText={`${deg}°`}
        />
        <Picker
          name="disk-doppler"
          legend={t('chapters.disk.widget.dopplerLegend')}
          options={[
            { id: 'on', label: t('chapters.disk.widget.dopplerOn') },
            { id: 'off', label: t('chapters.disk.widget.dopplerOff') },
          ]}
          value={doppler}
          onChange={(id) => setDoppler(id === 'off' ? 'off' : 'on')}
        />
        <p className="widget__note" aria-live="polite">
          {t(`chapters.disk.widget.note.${doppler}`)}
        </p>
      </div>
    </>
  )
}
