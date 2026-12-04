/**
 * App shell: router + the parts every page shares (skip link, top bar, footer).
 *
 * Pages:  "/"        → StoryPage   (scrolling explainer)
 *         "/sandbox" → SandboxPage (free-play black hole)
 * The active story chapter is tracked here because both the top bar (phone chapter menu)
 * and the story page (desktop rail) need it.
 */

import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { HashRouter, Link, Route, Routes, useLocation } from 'react-router'
import { TopBar } from './components/TopBar'
import { useActiveChapter } from './hooks/useActiveChapter'
import { QuizPage } from './pages/QuizPage'
import { SourcesPage } from './pages/SourcesPage'
import { SandboxPage } from './pages/SandboxPage'
import { StoryPage } from './pages/StoryPage'
import './styles/layout.css'

function Shell() {
  const { t } = useTranslation()
  const { pathname } = useLocation()
  const active = useActiveChapter(pathname)

  useEffect(() => scrollTo(0, 0), [pathname])

  return (
    <>
      <a
        className="skip-link"
        href="#main"
        onClick={(e) => (e.preventDefault(), document.getElementById('main')?.focus())}
      >
        {t('nav.skipToContent')}
      </a>
      <TopBar active={active} />
      <main id="main" tabIndex={-1} className={pathname === '/sandbox' ? 'main main--app' : 'main'}>
        <Routes>
          <Route path="/" element={<StoryPage active={active} />} />
          <Route path="/sandbox" element={<SandboxPage />} />
          <Route path="/quiz" element={<QuizPage />} />
          <Route path="/sources" element={<SourcesPage />} />
          <Route path="*" element={<StoryPage active={active} />} />
        </Routes>
      </main>
      {pathname !== '/sandbox' && (
        <footer className="footer">
          <span>{t('footer.madeBy')}</span>
          <Link to="/quiz">{t('footer.quiz')}</Link>
          <Link to="/sources">{t('footer.sources')}</Link>
          <a href="https://github.com/vipulkumar90/black-hole-explainer">{t('footer.source')}</a>
        </footer>
      )}
    </>
  )
}

// HashRouter: GitHub Pages has no SPA fallback, so /#/sandbox survives a reload.
export default function App() {
  return (
    <HashRouter>
      <Shell />
    </HashRouter>
  )
}
