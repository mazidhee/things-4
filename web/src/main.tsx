import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'

// Errors are kept for the in-app test script to report.
;(window as unknown as { __errs: string[] }).__errs = []
window.addEventListener('error', e => (window as unknown as { __errs: string[] }).__errs.push(String(e.message) + ' @' + e.filename + ':' + e.lineno))
import { api } from './lib/api'
import './styles/prototype.css'
import './styles/app.css'
import './styles/ux.css'

// Lets the in-app test script (web/tests/flows.js) read Things' state.
;(window as unknown as { __thingsAPI: typeof api }).__thingsAPI = api

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
