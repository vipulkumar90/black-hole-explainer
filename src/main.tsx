/**
 * Entry point. Loads global styles and translations, then mounts <App /> into index.html's #root.
 * Order matters: tokens.css (design variables) must load before base.css, which uses them.
 */

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/tokens.css'
import './styles/base.css'
import './i18n'
import App from './App.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
