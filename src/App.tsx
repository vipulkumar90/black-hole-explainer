/**
 * App shell: router + the parts every page shares (skip link, top bar, footer).
 *
 * Pages:  "/"        → StoryPage   (scrolling explainer)
 *         "/sandbox" → SandboxPage (free-play black hole)
 *         "/lab"     → LabPage     (small experiments; "/lab/rays" is the light-ray lab, "/lab/ring" the Einstein ring)
 * The active story chapter is tracked here because both the top bar (phone chapter menu)
 * and the story page (desktop rail) need it.
 */

import { Suspense, lazy, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { HashRouter, Link, Route, Routes, useLocation } from 'react-router'
import { TopBar } from './components/TopBar'
import { useActiveChapter } from './hooks/useActiveChapter'
import { StoryPage } from './pages/StoryPage'
import './styles/layout.css'

// The story is the landing page, so it ships in the main bundle. The other pages load when first visited.
const SandboxPage = lazy(() => import('./pages/SandboxPage').then((m) => ({ default: m.SandboxPage })))
const QuizPage = lazy(() => import('./pages/QuizPage').then((m) => ({ default: m.QuizPage })))
const LabPage = lazy(() => import('./pages/LabPage').then((m) => ({ default: m.LabPage })))
const RayLabPage = lazy(() => import('./pages/RayLabPage').then((m) => ({ default: m.RayLabPage })))
const MergerLabPage = lazy(() => import('./pages/MergerLabPage').then((m) => ({ default: m.MergerLabPage })))
const ScaleLabPage = lazy(() => import('./pages/ScaleLabPage').then((m) => ({ default: m.ScaleLabPage })))
const SpinLabPage = lazy(() => import('./pages/SpinLabPage').then((m) => ({ default: m.SpinLabPage })))
const RingLabPage = lazy(() => import('./pages/RingLabPage').then((m) => ({ default: m.RingLabPage })))
const SourcesPage = lazy(() => import('./pages/SourcesPage').then((m) => ({ default: m.SourcesPage })))

function Shell() {
  const { t } = useTranslation()
  const { pathname, state } = useLocation()
  const active = useActiveChapter(pathname)

  // Back to the top on every page change, unless the page was opened to jump to a chapter (StoryPage scrolls there).
  const jumpTo = (state as { chapter?: string } | null)?.chapter
  useEffect(() => {
    if (!jumpTo) scrollTo(0, 0)
  }, [pathname, jumpTo])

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
        <Suspense
          fallback={
            <p role="status" className="visually-hidden">
              {t('nav.loading')}
            </p>
          }
        >
          <Routes>
            <Route path="/" element={<StoryPage active={active} />} />
            <Route path="/sandbox" element={<SandboxPage />} />
            <Route path="/lab" element={<LabPage />} />
            <Route path="/lab/rays" element={<RayLabPage />} />
            <Route path="/lab/ring" element={<RingLabPage />} />
            <Route path="/lab/merger" element={<MergerLabPage />} />
            <Route path="/lab/scale" element={<ScaleLabPage />} />
            <Route path="/lab/spin" element={<SpinLabPage />} />
            <Route path="/quiz" element={<QuizPage />} />
            <Route path="/sources" element={<SourcesPage />} />
            <Route path="*" element={<StoryPage active={active} />} />
          </Routes>
        </Suspense>
      </main>
      {pathname !== '/sandbox' && (
        <footer className="footer">
          <span>{t('footer.madeBy')}</span>
          <Link to="/lab">{t('footer.lab')}</Link>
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
