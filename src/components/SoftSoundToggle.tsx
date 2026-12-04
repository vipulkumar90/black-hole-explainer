/**
 * The sandbox's "soft hum" switch. Off by default; the choice is remembered (key `bhx-hum`, prefixed because all the
 * GitHub Pages sites share one storage). Says plainly that the hum is made up: there is no sound in space.
 */

import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { saveHum } from '../hooks/useSoftSound'

export function SoftSoundToggle({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <div className="hum">
      <label className="hum__row" htmlFor={id}>
        <input
          id={id}
          type="checkbox"
          checked={on}
          onChange={(e) => {
            saveHum(e.target.checked)
            onChange(e.target.checked)
          }}
        />
        {t('sandbox.hum.label')}
      </label>
      <p className="hum__note">{t('sandbox.hum.note')}</p>
    </div>
  )
}
