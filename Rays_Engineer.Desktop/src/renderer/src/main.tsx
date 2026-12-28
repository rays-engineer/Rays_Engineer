import '@fontsource-variable/hanken-grotesk'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { applyTheme, useThemeStore } from './lib/theme'
import './index.css'

// Before the first paint, so the saved theme never flashes the default.
applyTheme(useThemeStore.getState().theme)

createRoot(document.getElementById('root')!).render(
    <StrictMode>
        <App />
    </StrictMode>,
)
