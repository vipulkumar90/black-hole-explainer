/**
 * Entry point. Loads global styles and translations, then mounts <App /> into index.html's #root.
 * Order matters: tokens.css (design variables) must load before base.css, which uses them.
 */

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
// Fonts are self-hosted (no request to Google, no render-blocking stylesheet). Only the Latin subsets load up front;
// the Japanese font loads when the page is in Japanese (see i18n/index.ts), and then only the pieces the text uses.
import '@fontsource/space-grotesk/latin-500.css'
import '@fontsource/space-grotesk/latin-700.css'
import '@fontsource/inter-tight/latin-400.css'
import '@fontsource/inter-tight/latin-500.css'
import '@fontsource/inter-tight/latin-600.css'
import './styles/tokens.css'
import './styles/base.css'
import './i18n'
import App from './App.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
