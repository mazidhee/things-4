import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { api } from './lib/api'
import './styles/prototype.css'
import './styles/app.css'

// Lets the in-app test script (web/tests/flows.js) read Things' state.
;(window as unknown as { __thingsAPI: typeof api }).__thingsAPI = api

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
