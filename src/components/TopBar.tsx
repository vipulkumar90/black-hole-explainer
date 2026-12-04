/**
 * Fixed header on every page: logo (home link), Story/Sandbox navigation, language + theme switches,
 * the phone/tablet chapter menu button, and (on the story page) the reading progress bar.
 */

import { useTranslation } from 'react-i18next'
import { Link, NavLink, useLocation } from 'react-router'
import type { ChapterId } from '../content/chapters'
import { ChapterSheet } from './ChapterSheet'
import { LanguageToggle } from './LanguageToggle'
import { ScrollProgress } from './ScrollProgress'
import { ThemeToggle } from './ThemeToggle'

export function TopBar({ active }: { active: ChapterId | null }) {
  const { t } = useTranslation()
  const onStory = useLocation().pathname === '/'

  return (
    <header className="topbar">
      <div className="topbar__inner">
        <Link to="/" className="brand" aria-label={t('meta.title')}>
          <svg className="brand__mark" viewBox="0 0 32 32" width="28" height="28" aria-hidden="true">
            <ellipse cx="16" cy="16" rx="14.5" ry="4.6" fill="none" stroke="var(--accent)" strokeWidth="2" />
            <circle cx="16" cy="16" r="7" fill="#07080c" stroke="var(--accent-soft)" strokeWidth="1" />
            <path d="M1.5 16a14.5 4.6 0 0 0 29 0" fill="none" stroke="var(--accent)" strokeWidth="2" />
          </svg>
          <span className="brand__word">{t('meta.title')}</span>
        </Link>

        <nav className="topbar__nav" aria-label={t('nav.primary')}>
          <NavLink to="/" end>
            {t('nav.story')}
          </NavLink>
          <NavLink to="/sandbox">{t('nav.sandbox')}</NavLink>
        </nav>

        <div className="topbar__actions">
          <LanguageToggle />
          <ThemeToggle labels={{ toDark: t('theme.toDark'), toLight: t('theme.toLight') }} />
          <ChapterSheet active={active} />
        </div>
      </div>
      {onStory && <ScrollProgress />}
    </header>
  )
}
