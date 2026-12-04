import { Trans, useTranslation } from 'react-i18next'
import { LanguageToggle } from './components/LanguageToggle'
import { ThemeToggle } from './components/ThemeToggle'

// Temporary shell for tasks 6–7. Replaced by the real layout in task 8.
export default function App() {
  const { t } = useTranslation()
  return (
    <main style={{ padding: 'var(--space-6)', display: 'grid', gap: 'var(--space-5)', maxWidth: '48rem' }}>
      <div style={{ display: 'flex', gap: 'var(--space-3)' }}>
        <LanguageToggle />
        <ThemeToggle labels={{ toDark: t('theme.toDark'), toLight: t('theme.toLight') }} />
      </div>
      <h1 style={{ fontSize: 'var(--step-5)' }}>
        <Trans i18nKey="hero.title" components={{ accent: <span style={{ color: 'var(--accent)' }} /> }} />
      </h1>
      <p style={{ color: 'var(--muted)' }}>{t('hero.lede')}</p>
    </main>
  )
}
