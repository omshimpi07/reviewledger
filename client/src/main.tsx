import { createRoot } from 'react-dom/client'
import { BrowserRouter, Routes, Route } from 'react-router-dom'
import '@fontsource-variable/geist'
import '@fontsource-variable/geist-mono'
import { App } from './App.js'

createRoot(document.getElementById('root')!).render(
  <BrowserRouter><Routes><Route path="*" element={<App />} /></Routes></BrowserRouter>
)
