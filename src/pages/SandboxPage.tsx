/**
 * Sandbox page: the black hole on its own stage with a control panel.
 * Phase 2 adds the real controls (mass, camera orbit, disk on/off, lensing strength).
 */

import { useTranslation } from 'react-i18next'
import { SceneBackdrop } from '../components/SceneBackdrop'
import './SandboxPage.css'

/** Layout shell only. Desktop/tablet-landscape: side panel. Phone/tablet-portrait: bottom panel (drag sheet in task 22). */
export function SandboxPage() {
  const { t } = useTranslation()
  return (
    <div className="sandbox">
      <div className="sandbox__stage">
        <SceneBackdrop variant="sandbox" />
        <h1 className="sandbox__title">{t('sandbox.title')}</h1>
      </div>
      <aside className="sandbox__panel" aria-labelledby="sandbox-controls">
        <h2 id="sandbox-controls">{t('sandbox.controls')}</h2>
        <p>{t('sandbox.lede')}</p>
        <p className="sandbox__soon">{t('sandbox.comingSoon')}</p>
      </aside>
    </div>
  )
}
